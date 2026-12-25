import net from 'net';

const PRIVATE_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
]);

export function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) {
    return null;
  }

  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) {
      return null;
    }
    value = (value << 8) | octet;
  }

  return value >>> 0;
}

export function isIpv4InCidr(
  ipInt: number,
  baseIp: string,
  prefixLen: number,
): boolean {
  const baseInt = ipv4ToInt(baseIp);
  if (baseInt === null || prefixLen < 0 || prefixLen > 32) {
    return false;
  }
  const mask = prefixLen === 0 ? 0 : (0xffffffff << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

export function normalizeIpv6(ip: string): string {
  return ip.split('%')[0].toLowerCase();
}

export function expandIpv6ToGroups(ip: string): number[] | null {
  const normalized = normalizeIpv6(ip);
  if (!normalized) {
    return null;
  }

  // 处理 ::ffff:a.b.c.d 映射形式
  const lastColon = normalized.lastIndexOf(':');
  let working = normalized;
  if (lastColon !== -1 && normalized.includes('.')) {
    const ipv4Part = normalized.slice(lastColon + 1);
    const v4 = ipv4ToInt(ipv4Part);
    if (v4 === null) {
      return null;
    }
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    working = `${normalized.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = working.split('::');
  if (halves.length > 2) {
    return null;
  }

  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves[1] ? halves[1].split(':').filter(Boolean) : [];

  if (halves.length === 1 && left.length !== 8) {
    return null;
  }
  if (halves.length === 2 && left.length + right.length >= 8) {
    return null;
  }

  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  const groups = [
    ...left,
    ...Array.from({ length: missing }, () => '0'),
    ...right,
  ];

  if (groups.length !== 8) {
    return null;
  }

  const numbers: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) {
      return null;
    }
    numbers.push(parseInt(g, 16));
  }

  return numbers;
}

export function isPrivateOrReservedIpv4Int(ipInt: number): boolean {
  return (
    isIpv4InCidr(ipInt, '0.0.0.0', 8) || // "this" network
    isIpv4InCidr(ipInt, '10.0.0.0', 8) || // RFC 1918
    isIpv4InCidr(ipInt, '100.64.0.0', 10) || // CGNAT RFC 6598
    isIpv4InCidr(ipInt, '127.0.0.0', 8) || // Loopback
    isIpv4InCidr(ipInt, '169.254.0.0', 16) || // Link-local & cloud metadata
    isIpv4InCidr(ipInt, '172.16.0.0', 12) || // RFC 1918
    isIpv4InCidr(ipInt, '192.0.0.0', 24) || // IETF protocol assignments
    isIpv4InCidr(ipInt, '192.0.2.0', 24) || // TEST-NET-1
    isIpv4InCidr(ipInt, '192.168.0.0', 16) || // RFC 1918
    isIpv4InCidr(ipInt, '198.18.0.0', 15) || // Benchmarking
    isIpv4InCidr(ipInt, '198.51.100.0', 24) || // TEST-NET-2
    isIpv4InCidr(ipInt, '203.0.113.0', 24) || // TEST-NET-3
    isIpv4InCidr(ipInt, '224.0.0.0', 4) || // Multicast
    isIpv4InCidr(ipInt, '240.0.0.0', 4) // Reserved / broadcast
  );
}

/**
 * 判断 IPv4 或 IPv6 地址是否属于私网、回环、链路本地、保留或组播地址。
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, '');
  if (!ip) {
    return true;
  }

  const ipVersion = net.isIP(normalizeIpv6(ip));
  if (ipVersion === 4) {
    const ipInt = ipv4ToInt(ip);
    if (ipInt === null) {
      return true;
    }

    return isPrivateOrReservedIpv4Int(ipInt);
  }

  if (ipVersion === 6) {
    const groups = expandIpv6ToGroups(ip);
    if (!groups) {
      return true;
    }

    const isUnspecified = groups.every((g) => g === 0);
    const isLoopback =
      groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1;
    if (isUnspecified || isLoopback) {
      return true;
    }

    // IPv4-mapped ::ffff:0:0/96 与 IPv4-compatible ::/96
    const isZeroPrefix5 =
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0;
    if (isZeroPrefix5 && (groups[5] === 0xffff || groups[5] === 0)) {
      const v4Int = ((groups[6] << 16) | groups[7]) >>> 0;
      return isPrivateOrReservedIpv4Int(v4Int);
    }

    // NAT64 well-known prefix 64:ff9b::/96 与 local-use 64:ff9b:1::/48
    if (groups[0] === 0x0064 && groups[1] === 0xff9b) {
      if (groups[2] === 0x0001) return true;
      if (
        groups[2] === 0 &&
        groups[3] === 0 &&
        groups[4] === 0 &&
        groups[5] === 0
      ) {
        const v4Int = ((groups[6] << 16) | groups[7]) >>> 0;
        return isPrivateOrReservedIpv4Int(v4Int);
      }
    }

    // 6to4 2002::/16 内嵌 IPv4
    if (groups[0] === 0x2002) {
      const v4Int = ((groups[1] << 16) | groups[2]) >>> 0;
      return isPrivateOrReservedIpv4Int(v4Int);
    }

    // fc00::/7 (Unique Local), fe80::/10 (Link Local), ff00::/8 (Multicast)
    const firstByte = groups[0] >> 8;
    if ((firstByte & 0xfe) === 0xfc) return true;
    if ((groups[0] & 0xffc0) === 0xfe80) return true;
    if (firstByte === 0xff) return true;

    return false;
  }

  return true;
}

/**
 * 同步校验 URL 格式与主机名是否可作为公网 HTTP(S) 请求目标。
 *
 * `allowPrivateNetwork` 仅用于「由管理端配置、用户不可控」的可信地址（例如
 * docker 内网的弹幕服务 `http://danmu-api:9321`），此类目标不是用户输入，
 * 因此允许指向私网；用户可控的外呼地址务必保持默认严格拦截。
 */
export function assertPublicHttpUrl(
  rawUrl: string,
  options?: { allowHttp?: boolean; allowPrivateNetwork?: boolean },
): URL {
  const allowHttp = options?.allowHttp ?? true;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('无效的 URL 地址');
  }

  if (
    parsed.protocol !== 'https:' &&
    (!allowHttp || parsed.protocol !== 'http:')
  ) {
    throw new Error('不支持的 URL 协议');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URL 不允许包含认证凭据');
  }

  const host = parsed.hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (!host) {
    throw new Error('URL 缺少主机名');
  }

  if (!options?.allowPrivateNetwork) {
    if (
      PRIVATE_HOSTNAMES.has(host) ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      throw new Error('禁止访问本地或内网地址');
    }

    if (net.isIP(normalizeIpv6(host)) !== 0 && isPrivateOrReservedIp(host)) {
      throw new Error('禁止访问内网或保留 IP 地址');
    }
  }

  return parsed;
}

function extractMappedIpv4FromV6Groups(groups: number[]): number | null {
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  ) {
    return ((groups[6] << 16) | groups[7]) >>> 0;
  }
  return null;
}

/**
 * 准确的 IP / CIDR 白名单匹配（支持 IPv4 位运算掩码与 IPv6 精确/前缀匹配，兼容 ::ffff:a.b.c.d 映射地址）。
 */
export function isIpInWhitelist(
  clientIp: string,
  allowedIPs: string[],
): boolean {
  const normalizedClient = normalizeIpv6(clientIp.trim());
  if (!normalizedClient) {
    return false;
  }

  const directClientV4 = ipv4ToInt(normalizedClient);
  const clientV6 =
    directClientV4 === null ? expandIpv6ToGroups(normalizedClient) : null;
  const clientV4 =
    directClientV4 ??
    (clientV6 ? extractMappedIpv4FromV6Groups(clientV6) : null);

  return allowedIPs.some((entry) => {
    const trimmed = entry.trim();
    if (!trimmed) {
      return false;
    }
    if (trimmed === '*') {
      return true;
    }

    if (trimmed.includes('/')) {
      const [networkRaw, maskRaw] = trimmed.split('/', 2);
      const network = normalizeIpv6(networkRaw.trim());
      const prefixLen = Number(maskRaw);
      if (!Number.isInteger(prefixLen)) {
        return false;
      }

      const netV4 = ipv4ToInt(network);
      if (netV4 !== null && clientV4 !== null) {
        return isIpv4InCidr(clientV4, network, prefixLen);
      }

      const netV6 = expandIpv6ToGroups(network);
      if (netV6 && clientV6 && prefixLen >= 0 && prefixLen <= 128) {
        let remaining = prefixLen;
        for (let i = 0; i < 8; i += 1) {
          if (remaining <= 0) return true;
          const bits = Math.min(16, remaining);
          const mask = (0xffff << (16 - bits)) & 0xffff;
          if ((clientV6[i] & mask) !== (netV6[i] & mask)) {
            return false;
          }
          remaining -= bits;
        }
        return true;
      }

      return false;
    }

    const normalizedAllowed = normalizeIpv6(trimmed);
    const directAllowedV4 = ipv4ToInt(normalizedAllowed);
    const allowedV6 =
      directAllowedV4 === null ? expandIpv6ToGroups(normalizedAllowed) : null;
    const allowedV4 =
      directAllowedV4 ??
      (allowedV6 ? extractMappedIpv4FromV6Groups(allowedV6) : null);

    if (clientV4 !== null && allowedV4 !== null) {
      return allowedV4 === clientV4;
    }
    if (clientV6 && allowedV6) {
      return clientV6.every((group, idx) => group === allowedV6[idx]);
    }

    return normalizedClient === normalizedAllowed;
  });
}

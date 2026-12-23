import { sanitizeNetDiskUrl } from '@/components/netdisk/cloudTypes';
import { isValidIPOrCIDR } from '@/components/TVBoxSecurityConfig';

describe('netdisk & tvbox security helpers', () => {
  test('sanitizeNetDiskUrl 仅放行安全外部协议，拦截 javascript:/data: XSS', () => {
    expect(sanitizeNetDiskUrl('https://pan.quark.cn/s/abc123')).toBe(
      'https://pan.quark.cn/s/abc123',
    );
    expect(sanitizeNetDiskUrl('magnet:?xt=urn:btih:123456')).toBe(
      'magnet:?xt=urn:btih:123456',
    );
    expect(sanitizeNetDiskUrl('ed2k://|file|demo.mkv|123|abc|/')).toBe(
      'ed2k://|file|demo.mkv|123|abc|/',
    );
    expect(sanitizeNetDiskUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeNetDiskUrl('JAVASCRIPT:void(0)')).toBeNull();
    expect(
      sanitizeNetDiskUrl('data:text/html,<script>alert(1)</script>'),
    ).toBeNull();
    expect(sanitizeNetDiskUrl('   ')).toBeNull();
  });

  test('isValidIPOrCIDR 正确校验 IPv4/IPv6 与 CIDR 前缀范围', () => {
    expect(isValidIPOrCIDR('192.168.1.100')).toBe(true);
    expect(isValidIPOrCIDR('192.168.1.0/24')).toBe(true);
    expect(isValidIPOrCIDR('10.0.0.0/0')).toBe(true);
    expect(isValidIPOrCIDR('192.168.1.0/32')).toBe(true);
    expect(isValidIPOrCIDR('192.168.1.0/33')).toBe(false);
    expect(isValidIPOrCIDR('192.168.1.0/99')).toBe(false);
    expect(isValidIPOrCIDR('999.1.1.1')).toBe(false);
    expect(isValidIPOrCIDR('2001:db8::1')).toBe(true);
    expect(isValidIPOrCIDR('2001:db8::/32')).toBe(true);
    expect(isValidIPOrCIDR('::1/128')).toBe(true);
    expect(isValidIPOrCIDR('::1/129')).toBe(false);
  });
});

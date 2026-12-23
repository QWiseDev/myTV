import crypto from 'crypto';

/**
 * 判断是否为豆瓣反爬 Challenge 页面（PoW）。
 * 当前常见特征：包含 sha512/ process(cha) / "载入中 ..."
 */
export function isDoubanChallengePage(html: string): boolean {
  return (
    html.includes('sha512') &&
    html.includes('process(cha)') &&
    html.includes('载入中')
  );
}

function sha512Hex(input: string): string {
  return crypto.createHash('sha512').update(input).digest('hex');
}

function extractHiddenValue(html: string, id: string): string | null {
  const match = html.match(
    new RegExp(`id=["']${id}["'][^>]*value=["']([^"']+)["']`),
  );
  return match ? match[1] : null;
}

export function getSetCookies(response: Response): string[] {
  // Headers.getSetCookie 在旧版 TS lib 中缺失，经 unknown 收窄探测
  const headers = response.headers as unknown as {
    getSetCookie?: () => string[];
  };
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie();
  }

  const single = response.headers.get('set-cookie');
  return single ? [single] : [];
}

/**
 * 把 Set-Cookie 解析为可直接回传的 Cookie 请求头。
 * 需要兼容两种形态：getSetCookie 返回的多条独立 Cookie，以及被 ", " 合并成一条的旧运行时
 * （此时按逗号切分，Expires 属性里的逗号因不含 "=" 会被过滤掉）。
 */
export function toCookieHeader(setCookies: string[]): string {
  return setCookies
    .flatMap((cookie) => cookie.split(','))
    .map((segment) => segment.split(';')[0].trim())
    .filter((pair) => pair.includes('='))
    .join('; ');
}

/**
 * PoW 解算内核（difficulty 前导零 + sha512），带迭代上限防止死循环。
 * douban-anti-crawler 的验证流程复用同一算法。
 */
export function solvePowNonce(
  cha: string,
  difficulty = 4,
  maxIterations = 5_000_000,
): number {
  const targetPrefix = '0'.repeat(difficulty);
  for (let nonce = 1; nonce <= maxIterations; nonce++) {
    if (sha512Hex(cha + nonce).startsWith(targetPrefix)) return nonce;
  }
  throw new Error(
    `PoW 解算失败（difficulty=${difficulty}，max=${maxIterations}）`,
  );
}

/**
 * 异步分片 PoW 解算：每 2000 次哈希通过 setImmediate 让出事件循环，避免长时间冻结 Node 主线程。
 */
export async function solvePowNonceAsync(
  cha: string,
  difficulty = 4,
  maxIterations = 5_000_000,
  signal?: AbortSignal,
): Promise<number> {
  const targetPrefix = '0'.repeat(difficulty);
  const YIELD_INTERVAL = 2000;
  for (let nonce = 1; nonce <= maxIterations; nonce++) {
    if (sha512Hex(cha + nonce).startsWith(targetPrefix)) return nonce;
    if (nonce % YIELD_INTERVAL === 0) {
      if (signal?.aborted) {
        throw new DOMException('PoW 解算已中止', 'AbortError');
      }
      await new Promise<void>((resolve) => {
        if (typeof setImmediate === 'function') {
          setImmediate(resolve);
        } else {
          setTimeout(resolve, 0);
        }
      });
    }
  }
  throw new Error(
    `PoW 解算失败（difficulty=${difficulty}，max=${maxIterations}）`,
  );
}

export async function bypassDoubanPowChallenge(options: {
  challengeUrl: string;
  html: string;
  userAgent: string;
  timeoutMs?: number;
}): Promise<{ html: string }> {
  const timeoutMs = options.timeoutMs ?? 15000;

  const tok = extractHiddenValue(options.html, 'tok');
  const cha = extractHiddenValue(options.html, 'cha');
  const red = extractHiddenValue(options.html, 'red');
  if (!tok || !cha || !red) {
    throw new Error('Challenge 页面解析失败：缺少 tok/cha/red');
  }

  const sol = await solvePowNonceAsync(cha, 4);

  // Challenge 页面一般来自 https://sec.douban.com/c?... ，表单 action="/c"
  // 需要提交到 challengeUrl 的 origin 上的 /c，而不是 movie.douban.com。
  const submitUrl = new URL('/c', options.challengeUrl).toString();
  const submitOrigin = new URL(options.challengeUrl).origin;

  const body = new URLSearchParams({
    tok,
    cha,
    sol: String(sol),
    red,
  }).toString();

  const submitController = new AbortController();
  const submitTimeoutId = setTimeout(() => submitController.abort(), timeoutMs);
  let submitResponse: Response;
  try {
    submitResponse = await fetch(submitUrl, {
      method: 'POST',
      signal: submitController.signal,
      redirect: 'manual',
      headers: {
        'User-Agent': options.userAgent,
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: submitOrigin,
        Referer: options.challengeUrl,
      },
      body,
    });
  } finally {
    clearTimeout(submitTimeoutId);
  }

  const setCookies = getSetCookies(submitResponse);
  const cookieHeader = toCookieHeader(setCookies);
  const redirectUrl = submitResponse.headers.get('location') || red;

  // 用解算后下发的 Cookie 回源获取真实页面（超时覆盖 body 读取阶段）
  const fetchController = new AbortController();
  const fetchTimeoutId = setTimeout(() => fetchController.abort(), timeoutMs);
  try {
    const realResponse = await fetch(redirectUrl, {
      signal: fetchController.signal,
      headers: {
        'User-Agent': options.userAgent,
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        Referer: 'https://movie.douban.com/',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
    });

    if (!realResponse.ok) {
      throw new Error(`Challenge 绕过失败：HTTP ${realResponse.status}`);
    }

    const html = await realResponse.text();
    return { html };
  } finally {
    clearTimeout(fetchTimeoutId);
  }
}

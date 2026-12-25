/**
 * @jest-environment node
 */

import {
  PayloadTooLargeError,
  readResponseBytesWithLimit,
  readResponseTextWithLimit,
} from './response-limits';
import { safeFetch } from '../url-safety';

describe('url-safety response-limits & redirects', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  test('readResponseBytesWithLimit rejects oversized declared content-length and streaming overflow', async () => {
    const cancel = jest.fn(async () => undefined);
    const declaredRes = {
      headers: new Headers({ 'content-length': '100' }),
      body: { cancel, getReader: jest.fn() },
    } as unknown as Response;

    await expect(readResponseBytesWithLimit(declaredRes, 10)).rejects.toThrow(
      PayloadTooLargeError,
    );
    expect(cancel).toHaveBeenCalledTimes(1);

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3, 4]));
        controller.enqueue(new Uint8Array([5, 6, 7, 8]));
        controller.close();
      },
    });
    const streamRes = new Response(stream);
    await expect(readResponseBytesWithLimit(streamRes, 6)).rejects.toThrow(
      PayloadTooLargeError,
    );
  });

  test('readResponseTextWithLimit checks content-length before falling back to response.text()', async () => {
    const textFn = jest.fn(async () => 'huge-payload');
    const res = {
      headers: new Headers({ 'content-length': '9999' }),
      text: textFn,
    } as unknown as Response;

    await expect(readResponseTextWithLimit(res, 100)).rejects.toThrow(
      PayloadTooLargeError,
    );
    expect(textFn).not.toHaveBeenCalled();
  });

  test('safeFetch throws clear error on malformed redirect Location header', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: 'http://[::invalid' },
      }),
    );

    await expect(
      safeFetch('https://example.com/start', { skipDnsCheck: true }),
    ).rejects.toThrow('无效的重定向地址');
  });
});

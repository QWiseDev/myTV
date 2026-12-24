/**
 * @jest-environment node
 */

import { parseUpstreamAiError } from './request.server';

describe('parseUpstreamAiError', () => {
  test('maps status codes to safe localized messages and extracts JSON details', () => {
    const raw = JSON.stringify({ error: { message: 'invalid api key' } });
    expect(parseUpstreamAiError(401, raw)).toEqual({
      errorMessage: 'API 密钥无效，请联系管理员检查配置',
      errorDetails: 'invalid api key',
    });

    expect(parseUpstreamAiError(429, '')).toEqual({
      errorMessage: 'API 请求频率受限，请稍后重试',
      errorDetails: '',
    });

    expect(
      parseUpstreamAiError(400, 'bad param', {
        badRequestMessage: 'AI 模型不支持当前请求参数或工具调用',
      }),
    ).toEqual({
      errorMessage: 'AI 模型不支持当前请求参数或工具调用',
      errorDetails: 'bad param',
    });

    expect(parseUpstreamAiError(502, 'x'.repeat(500))).toEqual({
      errorMessage: 'AI 服务器错误，请稍后重试',
      errorDetails: 'x'.repeat(240),
    });
  });
});

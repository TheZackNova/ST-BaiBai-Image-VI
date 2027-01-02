import { afterEach, describe, expect, it, vi } from 'vitest';
import { testNaiConnection } from './nai';

describe('testNaiConnection', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['https://image.novelai.net/', 'https://image.novelai.net/user/subscription'],
    ['https://proxy.example.com', 'https://proxy.example.com/ai/user/subscription'],
  ])('hỏi đúng địa chỉ gói đăng ký cho %s', async (url, expected) => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"tier":3,"active":true}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await testNaiConnection({ url, key: 'k' });
    expect(fetchMock.mock.calls[0][0]).toBe(expected);
    expect(result.message).toBeTruthy();
  });
});

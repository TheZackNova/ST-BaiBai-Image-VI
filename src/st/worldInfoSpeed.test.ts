import { afterEach, describe, expect, it, vi } from 'vitest';
import { scanWithoutTokenCount } from './worldInfoSpeed';

function host() {
  const handlers = new Set<(x: any) => void>();
  vi.stubGlobal('window', { SillyTavern: {
    getContext: () => ({
      eventSource: {
        on: (_: string, h: (x: any) => void) => handlers.add(h),
        removeListener: (_: string, h: (x: any) => void) => handlers.delete(h),
      },
      eventTypes: { WORLDINFO_ENTRIES_LOADED: 'loaded' },
    }),
  } });
  return { handlers, emit: (x: unknown) => [...handlers].forEach(h => h(x)) };
}

describe('scanWithoutTokenCount', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('đánh dấu trên bản sao, chừa mục sticky/cooldown, rồi gỡ listener', async () => {
    const { handlers, emit } = host();
    const original = { uid: 1 };
    const lore = { globalLore: [original, { uid: 2, sticky: 3 }, { uid: 3, cooldown: 2 }] };
    await scanWithoutTokenCount(async () => emit(lore));
    expect(lore.globalLore.map((e: any) => e.ignoreBudget)).toEqual([true, undefined, undefined]);
    expect(original).toEqual({ uid: 1 });
    expect(handlers.size).toBe(0);
  });

  it('gỡ listener cả khi quét lỗi', async () => {
    const { handlers } = host();
    await expect(scanWithoutTokenCount(async () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    expect(handlers.size).toBe(0);
  });
});

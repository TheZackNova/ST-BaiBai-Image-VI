import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPrefetchBatch, discardAllPrefetch, takePrefetch, type PrefetchProgress } from './prefetch';

interface Ctl { signal: AbortSignal; progress: PrefetchProgress; resolve: (v: string) => void; reject: (e: unknown) => void }

function job(tag: string) {
  const ctl = {} as Ctl;
  const onDiscard = vi.fn();
  const run = vi.fn((signal: AbortSignal, progress: PrefetchProgress) =>
    new Promise<string>((resolve, reject) => Object.assign(ctl, { signal, progress, resolve, reject })));
  return { spec: { tag, run, onDiscard }, ctl, onDiscard, run };
}

describe('prefetch', () => {
  beforeEach(() => discardAllPrefetch());

  it('chạy ngay khi thêm; thẻ nhận đúng kết quả mà không chạy lần hai', async () => {
    const a = job('A');
    createPrefetchBatch('s').add(a.spec);
    const claimed = takePrefetch<string>('s', 'A')!;
    const waiting = claimed.wait(new AbortController().signal, {});
    a.ctl.resolve('img');
    await expect(waiting).resolves.toBe('img');
    expect(a.run).toHaveBeenCalledTimes(1);
    expect(a.onDiscard).not.toHaveBeenCalled();
  });

  it('mỗi ảnh chỉ nhận được một lần; khác tag hoặc khác vị trí thì không nhận', () => {
    createPrefetchBatch('s').add(job('A').spec);
    expect(takePrefetch('s', 'B')).toBeNull();
    expect(takePrefetch('other', 'A')).toBeNull();
    expect(takePrefetch('s', 'A')).not.toBeNull();
    expect(takePrefetch('s', 'A')).toBeNull();
  });

  it('hai ảnh trùng tag: mỗi thẻ nhận một ảnh', () => {
    const batch = createPrefetchBatch('s');
    batch.add(job('A').spec);
    batch.add(job('A').spec);
    expect(takePrefetch('s', 'A')).not.toBeNull();
    expect(takePrefetch('s', 'A')).not.toBeNull();
    expect(takePrefetch('s', 'A')).toBeNull();
  });

  it('thẻ nhận muộn vẫn biết ảnh đã bắt đầu và đang chờ thử lại', () => {
    const a = job('A');
    createPrefetchBatch('s').add(a.spec);
    a.ctl.progress.onStart?.();
    a.ctl.progress.onRetry?.({ attempt: 1, max: 3 });
    const onStart = vi.fn();
    const onRetry = vi.fn();
    void takePrefetch<string>('s', 'A')!.wait(new AbortController().signal, { onStart, onRetry });
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledWith({ attempt: 1, max: 3 });
    a.ctl.progress.onRetry?.(null);
    expect(onRetry).toHaveBeenLastCalledWith(null);
  });

  it('huỷ trên thẻ thì huỷ luôn request vẽ trước', () => {
    const a = job('A');
    createPrefetchBatch('s').add(a.spec);
    const card = new AbortController();
    void takePrefetch<string>('s', 'A')!.wait(card.signal, {}).catch(() => {});
    card.abort();
    expect(a.ctl.signal.aborted).toBe(true);
  });

  it('keepOnly bỏ ảnh không khớp tag cuối, giữ ảnh khớp', () => {
    const a = job('A');
    const b = job('B');
    const batch = createPrefetchBatch('s');
    batch.add(a.spec);
    batch.add(b.spec);
    batch.keepOnly(['A']);
    expect(a.ctl.signal.aborted).toBe(false);
    expect(b.ctl.signal.aborted).toBe(true);
    expect(b.onDiscard).toHaveBeenCalledTimes(1);
    expect(takePrefetch('s', 'B')).toBeNull();
  });

  it('discard không đụng ảnh thẻ đã nhận, cũng không đụng lượt mới hơn', () => {
    const a = job('A');
    const old = createPrefetchBatch('s');
    old.add(a.spec);
    takePrefetch('s', 'A');
    const fresh = createPrefetchBatch('s');
    const b = job('B');
    fresh.add(b.spec);
    old.discard();
    expect(a.ctl.signal.aborted).toBe(false);
    expect(b.ctl.signal.aborted).toBe(false);
  });

  it('lượt mới cùng tin nhắn dọn ảnh thừa của lượt cũ', () => {
    const a = job('A');
    createPrefetchBatch('s').add(a.spec);
    createPrefetchBatch('s');
    expect(a.ctl.signal.aborted).toBe(true);
  });

  it('lượt đã discard không nhận thêm ảnh', () => {
    const batch = createPrefetchBatch('s');
    batch.discard();
    const a = job('A');
    batch.add(a.spec);
    expect(a.run).not.toHaveBeenCalled();
  });

  it('vẽ lỗi trước khi thẻ nhận: thẻ nhận đúng lỗi đó', async () => {
    const a = job('A');
    createPrefetchBatch('s').add(a.spec);
    a.ctl.reject(new Error('NAI 402'));
    await new Promise(r => setTimeout(r, 0));
    await expect(takePrefetch<string>('s', 'A')!.wait(new AbortController().signal, {})).rejects.toThrow('NAI 402');
  });
});

/**
 * Kho ảnh vẽ sớm: request vẽ đã gửi khi thẻ ảnh chưa tồn tại trong tin nhắn.
 *
 * Khoá = vị trí tin nhắn (scope) + nguyên văn tag. Thẻ chỉ nhận ảnh có tag giống hệt tag của
 * nó, nên ảnh vẽ theo bản tag đã bị thay không thể hiện nhầm chỗ.
 */

export interface PrefetchProgress {
  onStart?: () => void;
  onRetry?: (retry: { attempt: number; max: number } | null) => void;
}

export interface PrefetchSpec<T, D> {
  tag: string;
  run: (signal: AbortSignal, progress: PrefetchProgress) => Promise<T>;
  /** Ảnh bị bỏ khi chưa thẻ nào nhận. */
  onDiscard?: () => void;
  /** Dữ liệu đi kèm cho thẻ nhận (seed, mã lịch sử…). */
  data?: D;
}

export interface ClaimedPrefetch<T, D> {
  data: D | undefined;
  /** Chờ kết quả; tiến độ đã xảy ra trước lúc nhận được phát lại ngay. */
  wait: (signal: AbortSignal, progress: PrefetchProgress) => Promise<T>;
}

interface Job {
  scope: string;
  tag: string;
  data: unknown;
  controller: AbortController;
  promise: Promise<unknown>;
  started: boolean;
  retry: { attempt: number; max: number } | null;
  listener: PrefetchProgress;
  onDiscard?: () => void;
}

const jobs = new Set<Job>();

function drop(job: Job): void {
  if (!jobs.delete(job)) return;
  job.controller.abort();
  job.onDiscard?.();
}

export interface PrefetchBatch {
  add<T, D>(spec: PrefetchSpec<T, D>): void;
  /** Tag cuối cùng đã chốt: bỏ ảnh không khớp và ngừng nhận ảnh mới. */
  keepOnly(tags: string[]): void;
  /** Bỏ mọi ảnh của lượt này mà chưa thẻ nào nhận. */
  discard(): void;
}

export function createPrefetchBatch(scope: string): PrefetchBatch {
  for (const job of [...jobs]) if (job.scope === scope) drop(job);
  const own = new Set<Job>();
  let open = true;
  return {
    add(spec) {
      if (!open) return;
      const controller = new AbortController();
      const job: Job = {
        scope,
        tag: spec.tag,
        data: spec.data,
        controller,
        promise: Promise.resolve(),
        started: false,
        retry: null,
        listener: {},
        onDiscard: spec.onDiscard,
      };
      job.promise = spec.run(controller.signal, {
        onStart: () => {
          job.started = true;
          job.listener.onStart?.();
        },
        onRetry: retry => {
          job.retry = retry;
          job.listener.onRetry?.(retry);
        },
      });
      // Lỗi để dành cho thẻ nhận; không để trình duyệt báo unhandled rejection.
      job.promise.catch(() => {});
      jobs.add(job);
      own.add(job);
    },
    keepOnly(tags) {
      open = false;
      const wanted = [...tags];
      for (const job of own) {
        if (!jobs.has(job)) continue;
        const at = wanted.indexOf(job.tag);
        if (at >= 0) wanted.splice(at, 1);
        else drop(job);
      }
    },
    discard() {
      open = false;
      for (const job of own) drop(job);
    },
  };
}

/** Thẻ nhận ảnh vẽ sớm đúng tag của mình; không có thì null. Nhận xong, thẻ là chủ của ảnh. */
export function takePrefetch<T, D = unknown>(scope: string, tag: string): ClaimedPrefetch<T, D> | null {
  for (const job of jobs) {
    if (job.scope !== scope || job.tag !== tag) continue;
    jobs.delete(job);
    return {
      data: job.data as D | undefined,
      wait: (signal, progress) => {
        if (signal.aborted) job.controller.abort();
        else signal.addEventListener('abort', () => job.controller.abort(), { once: true });
        job.listener = progress;
        if (job.started) progress.onStart?.();
        if (job.retry) progress.onRetry?.(job.retry);
        return job.promise as Promise<T>;
      },
    };
  }
  return null;
}

/** Bỏ toàn bộ (đổi cuộc trò chuyện). */
export function discardAllPrefetch(): void {
  for (const job of [...jobs]) drop(job);
}

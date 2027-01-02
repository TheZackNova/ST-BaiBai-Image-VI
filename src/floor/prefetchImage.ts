import type { PrefetchBatch } from '@/floor/prefetch';
import { backendStatus, decideSeed, generateImage, type GenerateOutput } from '@/generate';
import { parseImageTagContent } from '@/st/imageTagRegex';
import { beginImage, failImage, safeHistory } from '@/state/history';
import { settings } from '@/state/settings';

/** Thẻ nhận ảnh vẽ sớm cần thêm: seed để lưu kèm ảnh, mã lịch sử để ghi kết quả. */
export interface PrefetchedImageData {
  seed: number;
  historyId: number | null;
}

export type PrefetchedImage = GenerateOutput;

export function prefetchScope(chatId: string, messageId: number, swipeId: number): string {
  return `${chatId}|${messageId}|${swipeId}`;
}

/** Lượt tạo tag này có được vẽ sớm không. */
export function canStreamGenerate(run: {
  /** Chỉ viết lại một ảnh hoặc chỉ làm vài đoạn được chọn. */
  partial: boolean;
  independent: boolean;
  hasChannel: boolean;
}): boolean {
  return (
    settings.autoTag.streamGenerate &&
    settings.autoTag.autoGenerate &&
    !run.partial &&
    run.independent &&
    run.hasChannel &&
    settings.defaultBackend === 'nai' &&
    backendStatus().configured
  );
}

/** Gửi vẽ một tag đã chốt nội dung. Vẫn xếp hàng chung với mọi ảnh NAI khác (generateImage). */
export function prefetchImage(batch: PrefetchBatch, tag: string, floor: number, seq: number): void {
  const content = parseImageTagContent(tag);
  const seed = decideSeed('nai');
  const input = {
    prompt: content.tag,
    nl: content.nl,
    negative: content.negative,
    characters: content.characters,
    size: content.size,
    seed,
  };
  const historyId = safeHistory(() =>
    beginImage({ backend: 'nai', model: backendStatus().model, ...input, floor, seq }),
  );
  batch.add<PrefetchedImage, PrefetchedImageData>({
    tag,
    data: { seed, historyId },
    run: (signal, progress) => generateImage(input, signal, progress),
    onDiscard: () => {
      if (historyId !== null) safeHistory(() => failImage(historyId, '', true));
    },
  });
}

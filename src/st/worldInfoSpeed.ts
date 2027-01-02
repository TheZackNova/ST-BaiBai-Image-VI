import { getContext } from '@/st/context';

/**
 * ST 的 checkWorldInfo 每激活一条就对「累计正文」数一次 token(OpenAI 类接口下每次都是一个
 * 请求),用来判断是否超出预算。我们的扫描给的是无限预算,这些计数纯属浪费(上百条时几十秒)。
 * 给条目打上 ignoreBudget 即可跳过;只改本次扫描拿到的副本,不动 ST 缓存与主对话。
 * sticky / cooldown 条目保持原样:ST 用条目哈希记它们的状态,改字段会让哈希对不上。
 */
export async function scanWithoutTokenCount<T>(scan: () => Promise<T>): Promise<T> {
  const ctx = getContext();
  const source = ctx?.eventSource;
  const event = (ctx?.eventTypes as unknown as Record<string, string> | undefined)?.WORLDINFO_ENTRIES_LOADED;
  const remove = source?.removeListener ?? source?.off;
  // 无法摘除监听就不挂:否则会一直影响主对话的预算
  if (!source || !event || !remove) return scan();

  let done = false;
  const detach = () => remove.call(source, event, handler);
  const handler = (lore: Record<string, unknown>) => {
    if (done) return;
    done = true; // 只处理紧接着的这一次加载,尽快让开
    for (const list of Object.values(lore ?? {})) {
      if (!Array.isArray(list)) continue;
      list.forEach((entry, i) => {
        if (entry && !entry.sticky && !entry.cooldown) list[i] = { ...entry, ignoreBudget: true };
      });
    }
    detach();
  };
  source.on(event, handler);
  try {
    return await scan();
  } finally {
    if (!done) detach();
  }
}

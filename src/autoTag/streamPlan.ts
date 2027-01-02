/**
 * Đọc dần JSON kế hoạch ảnh trong lúc AI còn đang viết, để gửi vẽ từng ảnh ngay khi
 * object của ảnh đó đóng ngoặc.
 *
 * Chỉ là đường tắt: kết quả chính thức vẫn do protocol.ts phân tích trên toàn văn. Ở đây
 * đoán sai (JSON nháp, sai định dạng) thì ảnh vẽ sớm không khớp tag cuối và bị bỏ
 * (floor/prefetch.ts), không bao giờ ghi nhầm vào tin nhắn.
 */

/** Vị trí ngay sau giá trị JSON bắt đầu tại start; -1 nếu giá trị chưa viết xong. */
function valueEnd(text: string, start: number): number {
  const first = text[start];
  if (first !== '{' && first !== '[' && first !== '"') {
    for (let i = start; i < text.length; i++) if (/[\s,}\]]/.test(text[i])) return i;
    return -1;
  }
  let depth = 0;
  let quoted = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '\\') i++;
      else if (char === '"') {
        quoted = false;
        if (!depth) return i + 1;
      }
    } else if (char === '"') quoted = true;
    else if (char === '{' || char === '[') depth++;
    else if ((char === '}' || char === ']') && --depth === 0) return i + 1;
  }
  return -1;
}

function skip(text: string, start: number, chars: RegExp): number {
  let i = start;
  while (i < text.length && chars.test(text[i])) i++;
  return i;
}

/**
 * Các ảnh đã đóng ngoặc. null = chưa dùng được: còn đang suy nghĩ, chưa có JSON, hoặc
 * `changes` chưa viết xong — vẽ khi chưa có hồ sơ ngoại hình sẽ ra nhân vật thiếu nét.
 */
export function readClosedImages(raw: string): { images: unknown[]; changes: unknown } | null {
  const text = raw.replace(/^[\s\S]*<\/think(?:ing)?>/i, '');
  if (/<think(?:ing)?\b/i.test(text)) return null;
  const open = text.search(/\{\s*"(?:changes|images)"\s*:/);
  if (open < 0) return null;

  const images: unknown[] = [];
  let changes: unknown;
  let closed = false;
  try {
    for (let i = open + 1; ; ) {
      i = skip(text, i, /[\s,]/);
      if (text[i] === '}') {
        closed = true;
        break;
      }
      const keyEnd = text[i] === '"' ? valueEnd(text, i) : -1;
      if (keyEnd < 0) break;
      const key: unknown = JSON.parse(text.slice(i, keyEnd));
      const start = skip(text, keyEnd, /[\s:]/);
      if (start >= text.length) break;
      if (key === 'images' && text[start] === '[') {
        for (let at = skip(text, start + 1, /[\s,]/); text[at] === '{'; at = skip(text, at, /[\s,]/)) {
          const end = valueEnd(text, at);
          if (end < 0) break;
          images.push(JSON.parse(text.slice(at, end)));
          at = end;
        }
      }
      const end = valueEnd(text, start);
      if (end < 0) break;
      if (key === 'changes') changes = JSON.parse(text.slice(start, end));
      i = end;
    }
  } catch {
    return null;
  }
  if (changes === undefined && !closed) return null;
  return { images, changes: changes ?? [] };
}

/**
 * Trả về hàm nhận toàn bộ phần chữ đã có. Mỗi khi có thêm ảnh đóng ngoặc, build nhận JSON
 * hợp lệ chỉ gồm các ảnh đã xong và trả danh sách kết quả; phần tử mới được báo qua onReady.
 */
export function createPlanStream<T>(
  build: (raw: string) => T[],
  onReady: (item: T, index: number) => void,
): (text: string) => void {
  let scanned = 0;
  let closedCount = 0;
  let reported = 0;
  return text => {
    // Chỉ dấu đóng ngoặc mới có thể hoàn tất thêm một ảnh; bỏ qua các mẩu chữ còn lại.
    const fresh = text.slice(scanned);
    scanned = text.length;
    if (!/[}\]]/.test(fresh)) return;
    const partial = readClosedImages(text);
    if (!partial || partial.images.length <= closedCount) return;
    closedCount = partial.images.length;
    try {
      const items = build(JSON.stringify(partial));
      for (; reported < items.length; reported++) onReady(items[reported], reported);
    } catch (error) {
      // Bản đầy đủ sẽ được kiểm tra lại và báo lỗi theo đường chính thức.
      console.debug('[Bách Bảo Hội] Chưa vẽ sớm được ảnh này, chờ đủ kết quả tag', error);
    }
  };
}

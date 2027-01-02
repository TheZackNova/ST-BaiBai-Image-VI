import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Chạy trọn luồng tạo tag cả tầng với một stream SSE thật, chỉ giả lập ST và request vẽ. */
const h = vi.hoisted(() => ({
  context: null as any,
  generateImage: vi.fn(),
  applyMessageText: vi.fn(),
  profiles: [] as any[],
  mode: 'independent',
}));

vi.mock('@/st/context', async original => ({
  ...(await original<object>()),
  getContext: () => h.context,
}));
vi.mock('@/st/messageEdit', () => ({ applyMessageText: h.applyMessageText }));
vi.mock('@/generate', () => ({
  backendStatus: () => ({ backend: 'nai', configured: true, model: 'nai-diffusion-4-5-full' }),
  decideSeed: () => 7,
  generateImage: h.generateImage,
}));
vi.mock('@/autoTag/presetMode', () => ({
  resolveTagGenSelection: () => ({ mode: h.mode, presetName: '', removedPreset: '' }),
}));
vi.mock('@/autoTag/prompt', () => ({
  autoTagProfile: () => ({ naiCharPrompts: true, nl: false, lockedSize: null, comic: false, castMode: 'auto' }),
  buildAutoTagMessages: async (...args: unknown[]) => {
    h.profiles.push({ ...(args[7] as object) });
    return [{ role: 'user', content: 'x' }];
  },
  buildPresetWorldInfoScanPrompts: () => [],
}));

import { cancelFloorTags, requestFloorTags } from '@/autoTag/runner';
import { discardAllPrefetch, takePrefetch } from '@/floor/prefetch';
import { parseImageTags } from '@/st/imageTagRegex';
import { settings } from '@/state/settings';

const image = (position: string, tag: string) =>
  JSON.stringify({ position, tag, characters: [{ name: 'An', tag: 'girl, @An, waving' }], size: 'landscape' });
const CHANGES = JSON.stringify([
  { name: 'An', field: 'new', fields: { sex: '1girl', hair: 'silver hair', eyes: 'red eyes' }, position: 'P1', reason: 'mới' },
]);

const tick = () => new Promise(resolve => setTimeout(resolve, 5));

function openStream() {
  let ctl!: ReadableStreamDefaultController<Uint8Array>;
  const response = new Response(new ReadableStream<Uint8Array>({ start: c => void (ctl = c) }), {
    headers: { 'Content-Type': 'text/event-stream' },
  });
  return {
    response,
    write: (content: string) =>
      ctl.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n`)),
    close: () => ctl.close(),
  };
}

describe('runner: vẽ ngay khi từng tag về', () => {
  let streams: ReturnType<typeof openStream>[];
  let saved = '';

  beforeEach(() => {
    discardAllPrefetch();
    h.profiles.length = 0;
    h.mode = 'independent';
    saved = '';
    vi.stubGlobal('toastr', { success: vi.fn(), warning: vi.fn(), info: vi.fn(), error: vi.fn() });
    const message = { mes: 'Đoạn một.\nĐoạn hai.', is_user: false, is_system: false, name: 'A', extra: {} };
    h.context = {
      chat: [message],
      name1: 'U',
      name2: 'A',
      getCurrentChatId: () => 'chat',
      getRequestHeaders: () => ({}),
      chatMetadata: {},
      extensionSettings: {},
    };
    streams = [openStream(), openStream()];
    let call = 0;
    vi.stubGlobal('fetch', vi.fn(async () => streams[call++].response));
    h.generateImage.mockReset().mockImplementation(() => new Promise(() => {}));
    h.applyMessageText.mockReset().mockImplementation(async (_floor: number, build: (text: string) => string | null) => {
      saved = build(message.mes) ?? '';
      return 'saved';
    });
    settings.enabled = true;
    settings.defaultBackend = 'nai';
    Object.assign(settings.autoTag, { autoGenerate: true, streamGenerate: true, retryCount: 0, minImages: 0, maxImages: 2 });
    settings.channels = [{ id: 'c', name: 'c', url: 'https://tag.example/v1', key: 'k', model: 'm', stream: false }] as any;
    settings.assignments.tagGen = 'c';
  });

  it('gửi vẽ ảnh 1 khi ảnh 2 còn đang viết; tag vẽ sớm trùng khít tag ghi vào tin nhắn', async () => {
    const run = requestFloorTags(0);
    await tick();
    expect(h.profiles[0].changesFirst).toBe(true);
    streams[0].write(`{"changes":${CHANGES},"images":[${image('P1', 'scene one')},{"position":"P2",`);
    await tick();
    expect(h.generateImage).toHaveBeenCalledTimes(1);
    const input = h.generateImage.mock.calls[0][0];
    expect(input).toMatchObject({ prompt: 'scene one', size: 'landscape', seed: 7 });
    expect(input.characters[0].tag).toContain('silver hair');
    expect(h.applyMessageText).not.toHaveBeenCalled();

    streams[0].write(`${image('P2', 'scene two').slice('{"position":"P2",'.length)}]}`);
    streams[0].close();
    await run;
    expect(h.generateImage).toHaveBeenCalledTimes(2);
    const tags = parseImageTags(saved);
    expect(tags).toHaveLength(2);
    for (const tag of tags) expect(takePrefetch('chat|0|0', tag)).not.toBeNull();
  });

  it('JSON hỏng: huỷ ảnh đã gửi, lượt thử lại vẽ theo tag mới', async () => {
    settings.autoTag.retryCount = 1;
    const run = requestFloorTags(0);
    await tick();
    streams[0].write(`{"changes":[],"images":[${image('P1', 'old')},{"position":"P2"`);
    await tick();
    const oldSignal = h.generateImage.mock.calls[0][1] as AbortSignal;
    expect(oldSignal.aborted).toBe(false);
    streams[0].close();
    await tick();
    expect(oldSignal.aborted).toBe(true);
    streams[1].write(`{"changes":[],"images":[${image('P1', 'new')}]}`);
    streams[1].close();
    await run;
    expect(h.generateImage.mock.calls.map(call => call[0].prompt)).toEqual(['old', 'new']);
    expect((h.generateImage.mock.calls[1][1] as AbortSignal).aborted).toBe(false);
  });

  it('không ghi được vào tin nhắn: huỷ ảnh đã gửi', async () => {
    h.applyMessageText.mockResolvedValue('swipe-changed');
    const run = requestFloorTags(0);
    await tick();
    streams[0].write(`{"changes":[],"images":[${image('P1', 'one')}]}`);
    streams[0].close();
    await run;
    expect((h.generateImage.mock.calls[0][1] as AbortSignal).aborted).toBe(true);
  });

  it('công tắc tắt: không gửi sớm, không tự bật stream', async () => {
    settings.autoTag.streamGenerate = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: `{"images":[${image('P1', 'one')}],"changes":[]}` } }] })),
      ),
    );
    await requestFloorTags(0);
    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string);
    expect(body.stream).toBe(false);
    expect(h.profiles[0].changesFirst).toBeUndefined();
    expect(h.generateImage).not.toHaveBeenCalled();
    expect(parseImageTags(saved)).toHaveLength(1);
  });

  it('người dùng huỷ giữa chừng: huỷ cả ảnh đã gửi', async () => {
    const run = requestFloorTags(0);
    await tick();
    streams[0].write(`{"changes":[],"images":[${image('P1', 'one')},`);
    await tick();
    cancelFloorTags(0);
    streams[0].close();
    await run;
    expect((h.generateImage.mock.calls[0][1] as AbortSignal).aborted).toBe(true);
    expect(h.applyMessageText).not.toHaveBeenCalled();
  });
});

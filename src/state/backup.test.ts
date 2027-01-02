import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ context: null as Record<string, any> | null, failUpload: false }));
vi.mock('@/st/context', () => ({ getContext: () => mocks.context }));

/** 一台「机器」:独立的 extensionSettings 与服务器文件。 */
function machine(baibai_image: unknown, files: Record<string, string> = {}) {
  vi.resetModules();
  const disk = new Map(Object.entries(files));
  mocks.context = {
    extensionSettings: { baibai_image },
    saveSettingsDebounced: vi.fn(),
    getRequestHeaders: () => ({}),
  };
  vi.stubGlobal('window', { addEventListener: vi.fn(), dispatchEvent: vi.fn() });
  vi.stubGlobal('toastr', { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() });
  vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
    if (url.startsWith('/api/')) {
      if (mocks.failUpload) return new Response('đầy đĩa', { status: 500 });
      const body = JSON.parse(init!.body!);
      const path =
        url === '/api/files/upload'
          ? `/user/files/${body.name}`
          : `/user/images/${body.ch_name}/${body.filename}.${body.format}`;
      disk.set(path, atob(body.data ?? body.image));
      return new Response(JSON.stringify({ path }));
    }
    return disk.has(url) ? new Response(disk.get(url)) : new Response('', { status: 404 });
  });
  return disk;
}

async function boot() {
  const s = await import('@/state/settings');
  await s.hydrateSettings();
  return { ...s, ...(await import('@/state/backup')), ...(await import('@/state/globalCharTags')) };
}

const source = () => ({
  ui: { theme: 'day', orbSize: 60 },
  channels: [{ id: 'ch1', name: 'Flash', url: 'https://llm', key: 'llm-key', model: 'm' }],
  assignments: { tagGen: 'ch1' },
  nai: {
    endpoints: [{ id: 'nep_official', key: 'nai-key' }],
    artistPresets: [{ id: 'art1', name: 'A', prompt: 'artist:x', previewPath: '/user/images/p/old.jpg' }],
    vibes: [
      { id: 'v1', name: 'V', dataPath: '/user/files/old-v.json', thumbnailPath: '', fingerprint: 'f' },
      { id: 'v2', name: 'Mất file', dataPath: '/user/files/gone.json', thumbnailPath: '', fingerprint: 'g' },
    ],
    preciseRefs: [],
    cardPreciseRefs: {
      'char:a.png': { refs: [{ id: 'r1', name: 'R', dataPath: '/user/files/old-r.json', thumbnailPath: '' }] },
    },
    plans: [{ id: 'p1', name: 'Plan', artistId: 'art1', vibeIds: ['v1', 'v2'], endpointId: 'nep_official' }],
    activePlanId: 'p1',
  },
});
const sourceFiles = {
  '/user/images/p/old.jpg': 'JPG',
  '/user/files/old-v.json': JSON.stringify({ image: 'aW1n', thumbnail: '', encodings: {} }),
  '/user/files/old-r.json': JSON.stringify({ image: 'cmVm', thumbnail: '' }),
};

describe('xuất / nhập toàn bộ cài đặt', () => {
  beforeEach(() => {
    mocks.failUpload = false;
  });

  it('chuyển đủ key, phương án, chuỗi họa sĩ, file đính kèm và nhân vật toàn cục sang máy khác', async () => {
    machine(source(), sourceFiles);
    const a = await boot();
    a.upsertGlobalCharTag({ name: 'Lan', fields: { hair: 'black hair' }, history: [] } as any);
    const { backup, skipped } = await a.buildBackup(true);
    expect(skipped).toEqual(['Mất file']);
    const text = JSON.stringify(backup);

    const disk = machine({ nai: { artistPresets: [{ id: 'cu', name: 'cũ', prompt: 'x' }] } });
    const b = await boot();
    const missing = await b.restoreBackup(b.parseBackup(text));
    expect(missing).toEqual(['Mất file']);

    const nai = b.settings.nai;
    expect(nai.endpoints[0].key).toBe('nai-key');
    expect(nai.artistPresets.map(p => p.id)).toEqual(['art1']);
    expect(disk.get(nai.artistPresets[0].previewPath!)).toBe('JPG');
    expect(nai.vibes.map(v => v.id)).toEqual(['v1']);
    expect(JSON.parse(disk.get(nai.vibes[0].dataPath)!).image).toBe('aW1n');
    expect(JSON.parse(disk.get(nai.cardPreciseRefs['char:a.png'].refs[0].dataPath)!).image).toBe('cmVm');
    expect(nai.plans[0]).toMatchObject({ id: 'p1', artistId: 'art1', vibeIds: ['v1'] });
    expect(b.settings.assignments.tagGen).toBe('ch1');
    expect(b.globalCharTagLib.entries.map(e => e.name)).toEqual(['Lan']);

    const { nextTick } = await import('vue');
    await nextTick();
    const saved = mocks.context!.extensionSettings;
    expect(saved.baibai_image.nai.endpoints[0].key).toBe('nai-key');
    expect(saved.baibai_api_channels.channels[0].key).toBe('llm-key');
  });

  it('xuất không kèm key thì file không có key, nhập vào giữ key của máy đích', async () => {
    machine(source(), sourceFiles);
    const a = await boot();
    const text = JSON.stringify((await a.buildBackup(false)).backup);
    expect(text).not.toMatch(/nai-key|llm-key/);
    expect(a.settings.nai.endpoints[0].key).toBe('nai-key');

    machine({ nai: { endpoints: [{ id: 'nep_official', key: 'key-may-dich' }] } });
    const b = await boot();
    await b.restoreBackup(b.parseBackup(text));
    expect(b.settings.nai.endpoints[0].key).toBe('key-may-dich');
  });

  it('tải file lên lỗi giữa chừng thì cài đặt cũ còn nguyên', async () => {
    machine(source(), sourceFiles);
    const a = await boot();
    const text = JSON.stringify((await a.buildBackup(true)).backup);
    machine({ nai: { artistPresets: [{ id: 'cu', name: 'cũ', prompt: 'x' }] } });
    const b = await boot();
    mocks.failUpload = true;
    await expect(b.restoreBackup(b.parseBackup(text))).rejects.toThrow();
    expect(b.settings.nai.artistPresets.map(p => p.id)).toEqual(['cu']);
  });

  it('từ chối file lạ và file từ bản mới hơn', async () => {
    machine({});
    const { parseBackup } = await boot();
    expect(() => parseBackup('{')).toThrow('không phải file cài đặt');
    expect(() => parseBackup('{"type":"khac","settings":{}}')).toThrow('không phải file cài đặt');
    expect(() => parseBackup('{"type":"baibai-image-settings","version":9,"settings":{}}')).toThrow('mới hơn');
  });
});

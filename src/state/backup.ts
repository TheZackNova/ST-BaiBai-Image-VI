import { bytesToBase64 } from '@/base64';
import { loadPreciseRefData, savePreciseRefFiles, CARD_AVATAR_PATH_PREFIX } from '@/backends/preciseRefStore';
import { loadVibeData, saveVibeFiles } from '@/backends/vibeStore';
import { ARTIST_PREVIEW_FOLDER, uploadUserImage } from '@/st/images';
import { globalCharTagLib, replaceGlobalCharTags } from '@/state/globalCharTags';
import {
  replaceSettings,
  settings,
  type ImageSettings,
  type NaiPreciseRef,
  type NaiPreciseRefData,
  type NaiVibeData,
} from '@/state/settings';
import { syncUiFromSettings } from '@/state/ui';
import { PLUGIN_VERSION } from '@/version';

/**
 * 全部设置的导出/导入(换机器用)。
 *
 * settings 里只有 Vibe / 精准参考 / 画师串预览图的**路径**,正文在 ST 服务器文件或本机 IndexedDB;
 * 光搬 settings 到另一台机器会全部断链,故备份里按原路径为键内嵌正文,导入时重新上传并改写路径。
 */

const BACKUP_TYPE = 'baibai-image-settings';
const BACKUP_VERSION = 1;

export interface SettingsBackup {
  type: typeof BACKUP_TYPE;
  version: number;
  pluginVersion: string;
  exportedAt: string;
  /** 是否含 API Key;不含时导入会保留本机同 id 条目的 Key。 */
  hasKeys: boolean;
  settings: ImageSettings;
  globalCharTags: unknown[];
  files: {
    vibes: Record<string, NaiVibeData>;
    preciseRefs: Record<string, NaiPreciseRefData>;
    /** 画师串预览图 base64(不含 data: 前缀)。 */
    previews: Record<string, string>;
  };
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** 全局 + 各角色卡的精准参考列表(对各列表原地修改即可)。 */
function preciseRefLists(s: ImageSettings): NaiPreciseRef[][] {
  return [
    s.nai?.preciseRefs,
    ...Object.values(s.nai?.cardPreciseRefs ?? {}).map(set => set?.refs),
  ].filter(Array.isArray);
}

async function fetchBase64(path: string): Promise<string> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return bytesToBase64(new Uint8Array(await response.arrayBuffer()));
}

/** 生成备份;读不到的文件不阻断导出,名字收进 skipped 交给界面提示。 */
export async function buildBackup(
  includeKeys: boolean,
): Promise<{ backup: SettingsBackup; skipped: string[] }> {
  const data = clone(settings) as ImageSettings;
  if (!includeKeys) for (const item of [...data.nai.endpoints, ...data.channels]) item.key = '';

  const files: SettingsBackup['files'] = { vibes: {}, preciseRefs: {}, previews: {} };
  const skipped: string[] = [];
  const attempt = async (name: string, work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      console.warn(`[Bách Bảo Hội] Xuất cài đặt: không đọc được file của “${name}”`, error);
      skipped.push(name);
    }
  };

  for (const vibe of data.nai.vibes) {
    await attempt(vibe.name, async () => {
      files.vibes[vibe.dataPath] = await loadVibeData(vibe);
    });
  }
  for (const ref of preciseRefLists(data).flat()) {
    // 角色卡封面是指向 /characters 的虚拟路径,没有自己的文件
    if (ref.dataPath.startsWith(CARD_AVATAR_PATH_PREFIX)) continue;
    await attempt(ref.name, async () => {
      files.preciseRefs[ref.dataPath] = await loadPreciseRefData(ref);
    });
  }
  for (const preset of data.nai.artistPresets) {
    const path = preset.previewPath;
    if (!path) continue;
    await attempt(preset.name, async () => {
      files.previews[path] = await fetchBase64(path);
    });
  }

  return {
    backup: {
      type: BACKUP_TYPE,
      version: BACKUP_VERSION,
      pluginVersion: PLUGIN_VERSION,
      exportedAt: new Date().toISOString(),
      hasKeys: includeKeys,
      settings: data,
      globalCharTags: clone(globalCharTagLib.entries),
      files,
    },
    skipped,
  };
}

/** 解析并校验备份文件;不是本插件的备份就抛可直接展示的错误。 */
export function parseBackup(text: string): SettingsBackup {
  let raw: Partial<SettingsBackup> | null = null;
  try {
    raw = JSON.parse(text) as Partial<SettingsBackup>;
  } catch {
    /* 落到下方统一报错 */
  }
  if (!raw || raw.type !== BACKUP_TYPE || !raw.settings || typeof raw.settings !== 'object') {
    throw new Error('Đây không phải file cài đặt của Bách Bảo Hội, hoặc file đã hỏng');
  }
  if (typeof raw.version !== 'number' || raw.version > BACKUP_VERSION) {
    throw new Error('File này được xuất từ bản plugin mới hơn, hãy cập nhật plugin trên máy này trước');
  }
  return {
    ...(raw as SettingsBackup),
    globalCharTags: Array.isArray(raw.globalCharTags) ? raw.globalCharTags : [],
    files: {
      vibes: raw.files?.vibes ?? {},
      preciseRefs: raw.files?.preciseRefs ?? {},
      previews: raw.files?.previews ?? {},
    },
  };
}

/**
 * 用备份整体替换本机设置。先把文件全部上传完,最后才一次性替换设置 ——
 * 中途失败抛错时,本机设置保持原样。返回备份里缺正文而未能带过来的条目名。
 */
export async function restoreBackup(backup: SettingsBackup): Promise<string[]> {
  const data = clone(backup.settings);
  const missing: string[] = [];

  if (Array.isArray(data.nai?.vibes)) {
    const kept: typeof data.nai.vibes = [];
    for (const vibe of data.nai.vibes) {
      const body = backup.files.vibes[vibe.dataPath];
      if (body) kept.push({ ...vibe, ...(await saveVibeFiles(body, null, vibe.id)) });
      else missing.push(vibe.name);
    }
    data.nai.vibes = kept;
  }
  for (const list of preciseRefLists(data)) {
    const kept: NaiPreciseRef[] = [];
    for (const ref of list) {
      const body = backup.files.preciseRefs[ref.dataPath];
      if (String(ref.dataPath).startsWith(CARD_AVATAR_PATH_PREFIX)) kept.push(ref);
      else if (body) kept.push({ ...ref, ...(await savePreciseRefFiles(body, null, ref.id)) });
      else missing.push(ref.name);
    }
    list.splice(0, list.length, ...kept);
  }
  for (const preset of data.nai?.artistPresets ?? []) {
    if (!preset.previewPath) continue;
    const image = backup.files.previews[preset.previewPath];
    if (image) {
      preset.previewPath = await uploadUserImage(ARTIST_PREVIEW_FOLDER, preset.id, image, 'jpg');
    } else {
      // 只丢预览图,画师串本身照常导入
      preset.previewPath = undefined;
      missing.push(`${preset.name} (ảnh xem trước)`);
    }
  }

  if (!backup.hasKeys) {
    const local = new Map([...settings.nai.endpoints, ...settings.channels].map(i => [i.id, i.key]));
    for (const item of [...(data.nai?.endpoints ?? []), ...(data.channels ?? [])]) {
      item.key = local.get(item.id) ?? '';
    }
  }

  replaceSettings(data);
  syncUiFromSettings();
  replaceGlobalCharTags(backup.globalCharTags);
  return missing;
}

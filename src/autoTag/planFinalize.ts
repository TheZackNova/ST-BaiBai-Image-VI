import {
  applyPositionedCharRefs,
  entriesAtPosition,
  type PositionedCharOp,
} from '@/autoTag/charAnchors';
import type { AutoTagProfile } from '@/autoTag/prompt';
import type { ImagePlan } from '@/autoTag/protocol';
import { bakeAppearance, comicAppearance, type ComicLayout } from '@/backends/mossLayout';
import {
  CHAR_TAG_FIELDS,
  createCharTagNewOp,
  createCharTagSetOp,
  emptyCharFields,
  type CharTagAutoOp,
  type CharTagEntry,
  type CharTagField,
} from '@/state/charTags';

/**
 * Biến kế hoạch AI trả về thành nội dung tag cuối cùng. Bản chính thức (runner) và bản vẽ sớm
 * dùng chung: hai bên phải ra tag giống hệt nhau thì thẻ mới nhận được ảnh vẽ sớm.
 */

/** 把 AI 报告的 changes 转成当前楼层操作;真正写回在正文 CAS 成功时一次完成。 */
function planChangeOps(plan: ImagePlan): PositionedCharOp[] {
  const ops: PositionedCharOp[] = [];
  for (const change of plan.changes) {
    let op: CharTagAutoOp | null = null;
    if (change.field === 'new') {
      // value 可能是结构化字段的 JSON 串(protocol.ts 拼),也可能是整串 tag 文本
      let fields: Partial<Record<CharTagField, string>> | null = null;
      let value = '';
      if (change.value.startsWith('{')) {
        try {
          const parsed = JSON.parse(change.value) as Record<string, unknown>;
          const picked: Partial<Record<CharTagField, string>> = {};
          for (const field of CHAR_TAG_FIELDS) {
            const value = parsed[field];
            if (typeof value === 'string' && value.trim()) picked[field] = value.trim();
          }
          if (Object.keys(picked).length) fields = picked;
        } catch {
          /* 非 JSON → 当整串处理 */
        }
      }
      if (!fields && change.value) value = change.value;
      op = createCharTagNewOp(
        {
          name: change.name,
          fields: { ...emptyCharFields(), ...(fields ?? {}) },
          raw: value,
          nl: change.nl ?? '',
          source: 'ai',
          desc: '',
        },
        change.reason,
      );
    } else if (change.field === 'nl') {
      op = createCharTagSetOp(change.name, 'nl', change.value || change.nl || '', change.reason);
    } else {
      op = createCharTagSetOp(change.name, change.field, change.value, change.reason);
    }
    if (op) ops.push({ op, sourceLine: change.sourceLine });
  }
  return ops.sort((left, right) => left.sourceLine - right.sourceLine);
}

/**
 * 漫画分镜里带 name 的人物:按库把固定外貌补进 caption。MOSS 靠逐字复用同一串词认人,
 * 交给 AI 抄写迟早会漂;库里查不到的名字原样留着,收进 unknown 交给调用方告警。
 */
function bakeComicAppearance(layout: ComicLayout, entries: CharTagEntry[], unknown: Set<string>): void {
  const byName = new Map(entries.map(entry => [entry.name, entry]));
  for (const item of layout.items) {
    if (item.label !== 'character' || !item.name) continue;
    const entry = byName.get(item.name);
    if (entry) item.caption = bakeAppearance(item.caption, comicAppearance(entry));
    else unknown.add(item.name);
  }
}

/**
 * changes 中真正生效的操作。锁定角色(全局库)不接受 AI changes:丢弃,不写入楼层、不参与 @替换。
 * 重放侧 applyCharTagOps 也会按锁定名再拦一次(旧消息里可能已存这类 ops)。
 */
export function planEffectiveOps(plan: ImagePlan, lockedNames: ReadonlySet<string>): PositionedCharOp[] {
  return planChangeOps(plan).filter(item => !lockedNames.has(item.op.name));
}

/** 就地补全每张图的 tag / nl / 画幅;返回库里查不到的角色名。 */
export function resolvePlanImages(
  plan: ImagePlan,
  profile: Pick<AutoTagProfile, 'nl' | 'lockedSize'>,
  entries: CharTagEntry[],
  ops: PositionedCharOp[],
  lockedNames: ReadonlySet<string>,
): Set<string> {
  const unknownNames = new Set<string>();
  for (const image of plan.images) {
    // 协议只要 tag 时,模型照写的 nl 一律丢掉(ComfyUI 关自然语言同一口径):
    // 留着它就会照常发送,开关等于没关。渠道锁了方向则统一改记锁定值——出图本就按锁走,
    // 这里只是让 tag 里记的方向与实际画幅一致。
    if (!profile.nl) {
      image.nl = '';
      for (const character of image.characters) character.nl = '';
    }
    if (profile.lockedSize) image.size = profile.lockedSize;
    if (image.layout) {
      bakeComicAppearance(
        image.layout,
        entriesAtPosition(entries, ops, image.sourceLine, lockedNames),
        unknownNames,
      );
      continue;
    }
    const tagRes = applyPositionedCharRefs(
      image.tag,
      entries,
      ops,
      image.sourceLine,
      'tag',
      lockedNames,
    );
    if (tagRes.text) image.tag = tagRes.text;
    if (image.nl) {
      const nlRes = applyPositionedCharRefs(
        image.nl,
        entries,
        ops,
        image.sourceLine,
        'nl',
        lockedNames,
      );
      image.nl = nlRes.text;
      for (const n of nlRes.unknown) unknownNames.add(n);
    }
    for (const character of image.characters) {
      const charTag = applyPositionedCharRefs(
        character.tag,
        entries,
        ops,
        image.sourceLine,
        'tag',
        lockedNames,
      );
      character.tag = charTag.text;
      for (const n of charTag.unknown) unknownNames.add(n);
      if (character.nl) {
        const charNl = applyPositionedCharRefs(
          character.nl,
          entries,
          ops,
          image.sourceLine,
          'nl',
          lockedNames,
        );
        character.nl = charNl.text;
        for (const n of charNl.unknown) unknownNames.add(n);
      }
    }
    for (const n of tagRes.unknown) unknownNames.add(n);
  }
  return unknownNames;
}

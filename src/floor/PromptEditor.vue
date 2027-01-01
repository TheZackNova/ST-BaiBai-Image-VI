<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import type { ImageCharacterPrompt } from '@/autoTag/protocol';
import type { Orientation } from '@/backends/size';
import BbiTextarea from '@/components/BbiTextarea.vue';
import Icon from '@/components/Icon.vue';
import ModalMask from '@/components/ModalMask.vue';
import { activeOrientationLock } from '@/state/settings';
import { containsTagMarkup, type ImageTagContent } from '@/st/imageTagRegex';

/**
 * 手动编辑生图提示词的弹窗(楼层卡片 ⋯ 菜单里的铅笔钮)。
 *
 * 【为什么编辑结构化字段而不是一个大文本框】
 * 卡片上那个 promptText(Card.vue)是拼给人看的展示串,带「角色: 小雪」「Negative: 」
 * 前缀,**不可逆解析**。这里按 ImageTagContent 的五个字段分别编辑,保存时由
 * serializeImageTag 统一序列化 —— 没给编辑的字段也原样带回,不会静默吃掉 characters。
 *
 * 【本组件是命令式挂载的(floor/promptEditor.ts),活得比卡片长】
 * 任一兄弟槽位出图都会重水合、销毁卡片,而弹窗还开着。故楼层坐标一律由调用方快照后
 * 传参,组件内绝不去读卡片的 props —— 与 Lightbox 同一条纪律。
 */

const props = defineProps<{
  /** 打开时的原始内容(解析结果);草稿以此为基准比对「有没有真的改」。 */
  content: ImageTagContent;
  /** 当前提示词下已有几张图(>1 时提示改提示词会收成一张)。 */
  historyCount: number;
  /** 后端是否已配置好(未配置时「应用并重新生成」不可点)。 */
  configured: boolean;
  /**
   * 这条 tag 与当前方案类型对不上(典型:插画 tag 遇上漫画方案)。非空时 AI 重写与
   * 「应用并重新生成」不可点——重写会按当前方案出一条对不上号的 tag,出图则注定被拒。
   */
  blockedReason?: string;
  /** 忙碌中(写回正在进行):禁用底部按钮,避免连点写两次。 */
  busy?: boolean;
  /**
   * AI 重写提示词在途(运行态在 floor/tagPlanState.ts,**不属于本弹窗**)。
   * 关窗不中断重写,重开的弹窗照样看到它亮着 —— 故由调用方按 store 传进来。
   */
  rewriting?: boolean;
  /** 本窗内已有过一次 AI 重写落盘:下面输入框里的是**已保存**的版本,明说一句。 */
  rewritten?: boolean;
  /**
   * 调用方要求关闭:置 true 后本组件播离场动画。
   * **不能反过来用 ref 拿组件实例**——本组件是 render(h(...)) 命令式挂载的,
   * 没有父组件实例,`ref` 的 owner 为 null:挂载时 Vue 静默跳过(有 parentComponent 护栏),
   * 卸载时那道护栏没有,直接读 owner.refs 抛 "Cannot read properties of null"。
   * 状态一律走 props/emit,别把 ref 当逃生口。
   */
  closing?: boolean;
}>();

const emit = defineEmits<{
  /** 应用;regenerate=true 表示写回后直接开跑出图。 */
  (e: 'apply', value: ImageTagContent, regenerate: boolean): void;
  /** 请求 AI 重写这一张的提示词(落盘与出图由调用方做,本组件只负责把结果读回草稿)。 */
  (e: 'rewrite'): void;
  /** 取消在途的 AI 重写。 */
  (e: 'cancel-rewrite'): void;
  /** 草稿是否已改动(调用方据此决定关窗前要不要问「放弃修改?」)。 */
  (e: 'dirty', value: boolean): void;
  (e: 'close'): void;
}>();

/**
 * 显隐态。**初值必须是 false**:Vue 的 <Transition> 默认不给首次渲染播动画(没有 appear),
 * 挂载时就 true 的话弹窗会硬邦邦地直接出现。挂载后翻成 true 才有入场动画 ——
 * 与设置页那些「open 从 false 翻上来」的弹窗表现一致。
 */
const open = ref(false);

const tag = ref(props.content.tag);
const nl = ref(props.content.nl);
const negative = ref(props.content.negative);
const size = ref<Orientation>(props.content.size);
const characters = ref<ImageCharacterPrompt[]>(
  props.content.characters.map(character => ({ ...character })),
);

/**
 * 当前渠道的画幅锁(null = 未锁,见 settings.ts 的 activeOrientationLock)。
 * 锁定时方向按钮显示锁定值并禁用:出图一律按锁走(generate.ts),这里再让人选只是个
 * 不起作用的开关。草稿里的 size 不动——正文里记下的方向原样保留,渠道改回「自动」即恢复。
 */
const lockedSize = computed<Orientation | null>(() => {
  const lock = activeOrientationLock();
  return lock === 'auto' ? null : lock;
});

/** 换行折成空格:与 parseImageTagContent 的 oneLine 同口径(提示词里换行没有意义)。 */
function oneLine(text: string): string {
  return text.trim().replace(/[\r\n]+/g, ' ');
}

/** 草稿归一后的结果 —— 保存与「有没有改」都以它为准,两处不能各算一次。 */
const draft = computed<ImageTagContent>(() => ({
  tag: oneLine(tag.value),
  nl: oneLine(nl.value),
  negative: oneLine(negative.value),
  characters: characters.value
    .map(character => ({
      name: oneLine(character.name),
      tag: oneLine(character.tag),
      nl: oneLine(character.nl),
    }))
    // 与 parseImageTagContent 同口径:name/tag 缺一条即丢弃(空行不落进正文)
    .filter(character => character.name && character.tag),
  size: size.value,
}));

function sameCharacters(a: ImageCharacterPrompt[], b: ImageCharacterPrompt[]): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (item, index) =>
      item.name === b[index].name && item.tag === b[index].tag && item.nl === b[index].nl,
  );
}

/**
 * 草稿与原始内容是否一致。**按字段比对,不比对序列化结果**:
 * 解析是容忍式的(裸文本 / 显式 <tag> / 缺子标签都收),序列化是规范式的,
 * 一个手写的非规范 tag 打开再原样保存,序列化出来的原文就变了 → promptHash 变了 →
 * 明明什么都没改,老图却全变成「旧提示词」。
 */
const dirty = computed(() => {
  const next = draft.value;
  return (
    next.tag !== props.content.tag ||
    next.nl !== props.content.nl ||
    next.negative !== props.content.negative ||
    next.size !== props.content.size ||
    !sameCharacters(next.characters, props.content.characters)
  );
});

/** 校验:tag 必填 + 全字段禁含子标签字面量(口径与 AI 侧同一份)。 */
const error = computed(() => {
  const next = draft.value;
  if (!next.tag) return 'Tag khung hình không được để trống';
  const fields: Array<[string, string]> = [
    ['Tag khung hình', next.tag],
    ['Ngôn ngữ tự nhiên', next.nl],
    ['Prompt tiêu cực', next.negative],
  ];
  for (const character of next.characters) {
    fields.push([`Nhân vật “${character.name}”`, `${character.name} ${character.tag} ${character.nl}`]);
  }
  for (const [label, value] of fields) {
    if (value && containsTagMarkup(value)) {
      return `${label} không được chứa thẻ <bbi_image> / <tag> / <nl> / <negative> / <characters> / <size>`;
    }
  }
  return '';
});

const canApply = computed(() => !error.value && !props.busy && !props.rewriting);

/** AI 重写与「应用并重新生成」不可用的原因;空 = 可用。 */
const drawBlocked = computed(
  () => props.blockedReason || (props.configured ? '' : 'Hãy cấu hình ở trang “Kênh” của Bách Bảo Hội trước'),
);

/**
 * AI 重写落盘后,把新提示词读回输入框。
 *
 * 重写是**真落盘**的(runner 写正文 + 出图),所以 content 变了就意味着「正文里现在
 * 是这一份」;弹窗里的草稿必须跟着换,否则用户点「应用」会拿旧草稿把刚重写的覆盖掉。
 * 刻意不问「要不要丢弃草稿」:重写是用户自己点的,且草稿内容原样躺在下面的输入框里,
 * 他看得见、随时能再改。
 */
watch(
  () => props.content,
  next => {
    tag.value = next.tag;
    nl.value = next.nl;
    negative.value = next.negative;
    size.value = next.size;
    characters.value = next.characters.map(character => ({ ...character }));
  },
);

function addCharacter(): void {
  characters.value.push({ name: '', tag: '', nl: '' });
}

function removeCharacter(index: number): void {
  characters.value.splice(index, 1);
}

function apply(regenerate: boolean): void {
  if (!canApply.value) return;
  emit('apply', draft.value, regenerate);
}

function rewrite(): void {
  if (props.busy || props.rewriting || drawBlocked.value) return;
  emit('rewrite');
}

/**
 * 关闭前的丢弃确认交给调用方(它有 confirmDialog,且要按 dirty 决定问不问)。
 * 重写在途时照常允许关闭:请求属于 tagPlanState 而非本弹窗,关窗不中断它,
 * 重开时还能接上(见 promptEditor.ts 的 rejoin)。
 */
function requestClose(): void {
  if (props.busy) return;
  emit('close');
}

// 草稿改动态推给调用方(它没有组件实例可读,见 closing prop 的注释)
watch(dirty, value => emit('dirty', value), { immediate: true });

// 调用方要求关闭 → 播离场动画;真正的卸载由调用方在动画时长后做
watch(
  () => props.closing,
  value => {
    if (value) open.value = false;
  },
);

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  // 捕获阶段:抢在 ST 的全局快捷键之前拿到 Esc(否则会连带关掉别的东西)
  event.stopPropagation();
  requestClose();
}

onMounted(() => {
  document.addEventListener('keydown', onKeydown, true);
  // 翻开 open 触发入场动画(见 open 的声明处);同一 tick 内改不算变化,故等一帧
  requestAnimationFrame(() => {
    open.value = true;
  });
});
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown, true);
});
</script>

<template>
  <ModalMask :open="open" top-layer @close="requestClose">
    <div
      class="bbi-modal bbi-modal-wide"
      role="dialog"
      aria-modal="true"
      aria-label="Sửa prompt"
    >
      <header class="bbi-modal-head">
        <span class="bbi-modal-title">Sửa prompt</span>
        <button class="bbi-icon-mini" type="button" title="Đóng" @click="requestClose">
          <Icon name="close" />
        </button>
      </header>

      <!-- AI 重写:手改与 AI 改是同一件事的两种手段,故聚在同一个弹窗里。
           跑完直接落盘并出图(见 promptEditor.ts),结果回填到下面的输入框。 -->
      <div class="bbi-rewrite-row">
        <button
          v-if="!rewriting"
          class="bbi-btn bbi-btn-sm"
          type="button"
          :disabled="busy || !!drawBlocked"
          :title="drawBlocked || 'Để AI đọc lại nội dung tầng này và viết lại prompt của ảnh này'"
          @click="rewrite"
        >
          <Icon name="sparkles" /> AI viết lại prompt
        </button>
        <template v-else>
          <span class="bbi-rewrite-busy">
            <span class="bbi-rewrite-spin" />
            AI đang viết lại prompt…
          </span>
          <button class="bbi-btn bbi-btn-sm" type="button" @click="emit('cancel-rewrite')">
            Huỷ viết lại
          </button>
        </template>
      </div>
      <p v-if="rewriting" class="bbi-editor-note">
        Viết xong sẽ lưu ngay, tạo ảnh theo prompt mới và điền kết quả vào các ô bên dưới. Đóng cửa sổ này bây giờ cũng không bị gián đoạn, mở lại vẫn thấy tiến độ.
      </p>
      <!-- 已落盘却没关窗:下面的输入框与「用户自己打了一半」长得一样,不说清哪份已生效,
           用户会以为还得再点一次「应用」(或反过来以为草稿也存了)。 -->
      <p v-else-if="rewritten" class="bbi-editor-note">
        AI đã viết lại xong, prompt mới đã lưu và bắt đầu tạo ảnh; nội dung bên dưới chính là nó. Muốn chỉnh thêm thì sửa trực tiếp rồi bấm “Áp dụng”.
      </p>

      <div class="bbi-modal-field">
        <span class="bbi-modal-label">Tag khung hình (tag danbooru ngắn, cách nhau bằng dấu phẩy)</span>
        <BbiTextarea
          v-model="tag"
          class="bbi-prompt-area"
          :rows="4"
          :max-rows="14"
          mono
          placeholder="1girl, long black hair, school uniform, classroom"
        />
      </div>

      <div class="bbi-modal-field">
        <span class="bbi-modal-label">Ngôn ngữ tự nhiên (để trống được; một số backend/model dùng)</span>
        <BbiTextarea
          v-model="nl"
          class="bbi-prompt-area"
          :rows="2"
          :max-rows="10"
          placeholder="A girl standing by the classroom window at sunset."
        />
      </div>

      <div class="bbi-modal-field">
        <span class="bbi-modal-label">Prompt tiêu cực riêng của ảnh này (để trống được; cộng thêm vào từ tiêu cực cấp kênh)</span>
        <BbiTextarea
          v-model="negative"
          class="bbi-prompt-area"
          :rows="2"
          :max-rows="10"
          mono
          placeholder="extra people, duplicate"
        />
      </div>

      <div class="bbi-modal-field">
        <span class="bbi-modal-label">Hướng khung (số pixel cụ thể đặt ở trang “Kênh”)</span>
        <div class="bbi-segmented" role="tablist" aria-label="Hướng khung">
          <button
            class="bbi-seg"
            :class="{ 'is-on': (lockedSize ?? size) === 'portrait' }"
            type="button"
            role="tab"
            :aria-selected="(lockedSize ?? size) === 'portrait'"
            :disabled="!!lockedSize"
            @click="size = 'portrait'"
          >
            Dọc
          </button>
          <button
            class="bbi-seg"
            :class="{ 'is-on': (lockedSize ?? size) === 'landscape' }"
            type="button"
            role="tab"
            :aria-selected="(lockedSize ?? size) === 'landscape'"
            :disabled="!!lockedSize"
            @click="size = 'landscape'"
          >
            Ngang
          </button>
        </div>
        <span v-if="lockedSize" class="bbi-field-hint">
          Kênh hiện tại đã khoá {{ lockedSize === 'portrait' ? 'Dọc' : 'Ngang' }}, mọi ảnh đều theo hướng này; muốn mỗi ảnh theo hướng riêng thì vào trang “Kênh”, đổi lại thành “Tự động” ở cạnh kích thước.
        </span>
      </div>

      <div class="bbi-modal-field">
        <span class="bbi-modal-label">
          Prompt nhân vật (nhiều nhân vật; chỉ backend NAI gửi đi)
        </span>
        <div v-for="(character, index) in characters" :key="index" class="bbi-char-row">
          <input
            v-model="character.name"
            class="bbi-input bbi-char-name"
            type="text"
            placeholder="Tên nhân vật"
          />
          <input
            v-model="character.tag"
            class="bbi-input bbi-char-tag"
            type="text"
            placeholder="tag (ví dụ girl, black hair)"
          />
          <input
            v-model="character.nl"
            class="bbi-input bbi-char-nl"
            type="text"
            placeholder="Ngôn ngữ tự nhiên (có thể trống)"
          />
          <button
            class="bbi-icon-mini"
            type="button"
            title="Xoá nhân vật này"
            @click="removeCharacter(index)"
          >
            <Icon name="trash" />
          </button>
        </div>
        <button class="bbi-btn bbi-btn-sm bbi-char-add" type="button" @click="addCharacter">
          <Icon name="plus" /> Thêm nhân vật
        </button>
        <span class="bbi-field-hint">Phải điền cả tên nhân vật và tag mới có hiệu lực, dòng để trống sẽ tự bỏ khi lưu.</span>
      </div>

      <!-- 改提示词会换 promptHash 桶,而 stale 态只显示最新一张、翻页器不出现。
           这是既有存储设计,但手动改提示词会让它从边角情况变成日常,故明确告知。 -->
      <p v-if="historyCount > 1" class="bbi-editor-note">
        Prompt hiện tại đã có {{ historyCount }} ảnh. Sau khi sửa chỉ hiện ảnh mới nhất (ảnh không bị xoá, sửa prompt về như cũ là tìm lại được hết).
      </p>

      <p v-if="error" class="bbi-editor-error">{{ error }}</p>

      <footer class="bbi-modal-foot">
        <span class="bbi-modal-foot-spacer"></span>
        <button class="bbi-btn" type="button" :disabled="busy" @click="requestClose">Huỷ</button>
        <button class="bbi-btn" type="button" :disabled="!canApply" @click="apply(false)">
          Áp dụng
        </button>
        <button
          class="bbi-btn bbi-btn-primary"
          type="button"
          :disabled="!canApply || !!drawBlocked"
          :title="drawBlocked || 'Lưu prompt và tạo ảnh ngay'"
          @click="apply(true)"
        >
          <Icon name="palette" /> Áp dụng và tạo lại
        </button>
      </footer>
    </div>
  </ModalMask>
</template>

<style scoped>
/* —— 以下四条在 base.css 里不是全局的,scoped 过不了组件边界,各处各抄一份
      (同 ConfirmDialog.vue 的做法) —— */
.bbi-modal-wide {
  max-width: 680px;
}

.bbi-icon-mini {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 1px solid var(--bbi-line-strong);
  border-radius: var(--bbi-radius-sm);
  background: var(--bbi-surface);
  color: var(--bbi-ink-soft);
  cursor: pointer;
  font-size: 14px;
}
.bbi-icon-mini:hover {
  color: var(--bbi-accent);
  border-color: var(--bbi-accent);
}

.bbi-modal-foot-spacer {
  flex: 1 1 auto;
}

.bbi-prompt-area {
  line-height: 1.6;
  font-size: 12.5px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  tab-size: 2;
}

/* —— 角色行:名字窄、tag 与自然语言各占一半,删除钮跟在末尾 —— */
.bbi-char-row {
  display: flex;
  gap: 6px;
  align-items: center;
  margin-top: 6px;
}
.bbi-char-name {
  flex: 0 0 96px;
  min-width: 0;
}
.bbi-char-tag,
.bbi-char-nl {
  flex: 1 1 0;
  min-width: 0;
}
.bbi-char-add {
  align-self: flex-start;
  margin-top: 8px;
}

/* —— AI 重写行:钉在标题下方,与下面的字段区拉开 —— */
.bbi-rewrite-row {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}

.bbi-rewrite-busy {
  display: inline-flex;
  gap: 7px;
  align-items: center;
  font-size: 12.5px;
  color: var(--bbi-ink-soft);
}

.bbi-rewrite-spin {
  width: 12px;
  height: 12px;
  border: 2px solid var(--bbi-line-strong);
  border-top-color: var(--bbi-accent);
  border-radius: 50%;
  animation: bbi-rewrite-spin 0.7s linear infinite;
}

@keyframes bbi-rewrite-spin {
  to {
    transform: rotate(360deg);
  }
}

.bbi-editor-note {
  margin: 0;
  padding: 8px 10px;
  border-radius: var(--bbi-radius-sm);
  background: var(--bbi-surface-2);
  font-size: 12px;
  line-height: 1.7;
  color: var(--bbi-ink-soft);
}

.bbi-editor-error {
  margin: 0;
  font-size: 12px;
  line-height: 1.7;
  color: var(--bbi-danger);
}

/* 窄屏:角色行改竖排,否则三个输入框挤成条 */
@media (max-width: 560px) {
  .bbi-char-row {
    flex-wrap: wrap;
  }
  .bbi-char-name {
    flex: 1 1 100%;
  }
  .bbi-char-tag,
  .bbi-char-nl {
    flex: 1 1 100%;
  }
}
</style>

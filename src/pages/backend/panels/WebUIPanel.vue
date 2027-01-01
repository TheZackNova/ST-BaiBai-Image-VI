<script setup lang="ts">
import Collapsible from '@/components/Collapsible.vue';
import Icon from '@/components/Icon.vue';
import { settings } from '@/state/settings';
import { ref } from 'vue';

// 占位状态,功能接入后移到 settings.webui
const hiresFix = ref(false);
</script>

<template>
  <div class="panel">
    <p class="bbi-page-intro">Stable Diffusion WebUI (A1111 / Forge / reForge), dùng API /sdapi/v1.</p>

    <div class="bbi-sections">
      <Collapsible title="Cấu hình" :open="false">
        <div class="bbi-field">
          <div class="bbi-field-head">
            <span class="bbi-field-label">Địa chỉ dịch vụ</span>
          </div>
          <input
            class="bbi-input"
            type="text"
            v-model="settings.webui.url"
            placeholder="http://127.0.0.1:7860"
            spellcheck="false"
          />
        </div>

        <div class="bbi-field">
          <div class="bbi-field-head">
            <span class="bbi-field-label">Từ chất lượng tích cực</span>
          </div>
          <input
            class="bbi-input"
            type="text"
            v-model="settings.webui.qualityTags"
            placeholder="masterpiece, best quality, ..."
            spellcheck="false"
          />
          <p class="bbi-field-hint">Tự ghép vào đầu prompt tích cực khi tạo</p>
        </div>

        <div class="bbi-field">
          <div class="bbi-field-head">
            <span class="bbi-field-label">Prompt tiêu cực</span>
          </div>
          <input
            class="bbi-input"
            type="text"
            v-model="settings.webui.negativePrompt"
            placeholder="lowres, bad anatomy, ..."
            spellcheck="false"
          />
        </div>

        <div class="bbi-field">
          <div class="bbi-field-head">
            <span class="bbi-field-label">Độ phân giải</span>
          </div>
          <input
            class="bbi-input"
            type="text"
            v-model="settings.webui.resolution"
            placeholder="Ví dụ 832×1216"
            spellcheck="false"
          />
        </div>

        <div class="conn-actions">
          <button class="bbi-btn" type="button" disabled title="Chức năng đang phát triển">
            <Icon name="plug" />
            Kiểm tra kết nối
          </button>
        </div>
      </Collapsible>

      <Collapsible title="Tham số mặc định" :open="true">
        <div class="be-grid">
          <div class="bbi-field">
            <div class="bbi-field-head">
              <span class="bbi-field-label">Model (Checkpoint)</span>
            </div>
            <select class="bbi-input bbi-select" disabled>
              <option>(tự lấy sau khi kết nối)</option>
            </select>
          </div>
          <div class="bbi-field">
            <div class="bbi-field-head">
              <span class="bbi-field-label">Bộ lấy mẫu</span>
            </div>
            <select class="bbi-input bbi-select" disabled>
              <option>(tự lấy sau khi kết nối)</option>
            </select>
          </div>
          <div class="bbi-field">
            <div class="bbi-field-head">
              <span class="bbi-field-label">Số bước</span>
            </div>
            <input class="bbi-input" type="number" placeholder="28" disabled />
          </div>
          <div class="bbi-field">
            <div class="bbi-field-head">
              <span class="bbi-field-label">CFG Scale</span>
            </div>
            <input class="bbi-input" type="number" placeholder="7" disabled />
          </div>
          <div class="bbi-field">
            <div class="bbi-field-head">
              <span class="bbi-field-label">Rộng</span>
            </div>
            <input class="bbi-input" type="number" placeholder="832" disabled />
          </div>
          <div class="bbi-field">
            <div class="bbi-field-head">
              <span class="bbi-field-label">Cao</span>
            </div>
            <input class="bbi-input" type="number" placeholder="1216" disabled />
          </div>
        </div>
        <label class="bbi-switch-row">
          <span class="bbi-field-label">Hires. fix (phóng nét)</span>
          <input v-model="hiresFix" type="checkbox" class="bbi-checkbox" disabled />
        </label>
        <p class="bbi-field-hint">Các tham số đang phát triển, hiện chỉ để xem.</p>
      </Collapsible>
    </div>
  </div>
</template>

<style scoped>
.be-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 0 12px;
}
@media (max-width: 640px) {
  .be-grid {
    grid-template-columns: 1fr;
  }
}
.conn-actions {
  display: flex;
  justify-content: flex-end;
}
</style>

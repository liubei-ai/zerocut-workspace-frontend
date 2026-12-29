<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';

import client from '@/api/api2client';
import ResponsivePageHeader from '@/components/common/ResponsivePageHeader.vue';
import { Permission } from '@/constants/permissions';
import { useUserStore } from '@/stores/userStore';

const tiers = [
  { key: 'basicPricePercent', label: '基础会员' },
  { key: 'standardPricePercent', label: '标准会员' },
  { key: 'premiumPricePercent', label: '高级会员' },
] as const;
type RateKey = (typeof tiers)[number]['key'];
type Row = Record<RateKey, number> & {
  id: number;
  packageName: string;
  packageCode: string;
  currentPriceCents: number;
  creditsAmount: number;
  isActive: boolean;
  sortOrder: number;
};
const path = '/admin/recharge-packages';
const user = useUserStore();
const rows = ref<Row[]>([]);
const loading = ref(false);
const saving = ref(false);
const message = ref('');
const saved = ref(false);
const draft = ref<Row | null>(null);
const rates = ref<Record<RateKey, number>>({
  basicPricePercent: 10,
  standardPricePercent: 10,
  premiumPricePercent: 10,
});
const validRate = (v: number) =>
  Number.isFinite(v) && v >= 0.1 && v <= 10 && Number.isInteger(v * 10);
const credits = ref('');
const yuan = ref('');
const cents = computed(() => Math.round(Number(yuan.value) * 100));
const validCredits = computed(
  () =>
    /^[0-9]+$/.test(credits.value) &&
    Number(credits.value) > 0 &&
    Number(credits.value) <= 2147483647
);
const validPrice = computed(
  () =>
    /^[0-9]+(?:[.][0-9]{1,2})?$/.test(yuan.value) && cents.value > 0 && cents.value <= 2147483647
);
const valid = computed(
  () =>
    draft.value &&
    validCredits.value &&
    validPrice.value &&
    tiers.every(t => validRate(rates.value[t.key])) &&
    Number.isInteger(draft.value.sortOrder) &&
    draft.value.sortOrder >= 0 &&
    draft.value.sortOrder <= 2147483647
);
const price = (row: Pick<Row, 'currentPriceCents'>, pct = 100) =>
  '¥' + (Math.max(1, Math.round((row.currentPriceCents * pct) / 100)) / 100).toFixed(2);
async function load() {
  loading.value = true;
  message.value = '';
  try {
    rows.value = (await client.get<Row[]>(path)).data;
  } catch {
    message.value = '加载失败，请刷新重试';
  } finally {
    loading.value = false;
  }
}
function edit(row: Row) {
  message.value = '';
  draft.value = { ...row };
  credits.value = String(row.creditsAmount);
  yuan.value = (row.currentPriceCents / 100).toFixed(2);
  for (const t of tiers) rates.value[t.key] = row[t.key] / 10;
}
async function save() {
  const row = draft.value;
  if (!row || !valid.value || saving.value) return;
  saving.value = true;
  message.value = '';
  try {
    const payload = {
      creditsAmount: Number(credits.value),
      currentPriceCents: cents.value,
      isActive: row.isActive,
      sortOrder: row.sortOrder,
      ...Object.fromEntries(tiers.map(t => [t.key, Math.round(rates.value[t.key] * 10)])),
    };
    const updated = (await client.put<Row>(path + '/' + row.id, payload)).data;
    rows.value = rows.value
      .map(r => (r.id === row.id ? updated : r))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
    draft.value = null;
    saved.value = true;
  } catch {
    message.value = '保存失败，请检查配置和权限后重试';
  } finally {
    saving.value = false;
  }
}
onMounted(load);
</script>
<template>
  <div>
    <ResponsivePageHeader title="充值管理" />
    <v-card elevation="2">
      <v-card-text class="d-flex align-center ga-3 flex-wrap">
        <div class="flex-grow-1">
          <div class="text-h6">积分充值套餐</div>
          <div class="text-body-2 text-medium-emphasis">
            共 {{ rows.length }} 个套餐，已上架
            {{ rows.filter(r => r.isActive).length }} 个。会员价按当前售价计算，积分数量不变。
          </div>
        </div>
        <v-btn variant="outlined" prepend-icon="mdi-refresh" :loading="loading" @click="load"
          >刷新</v-btn
        >
      </v-card-text>
      <v-alert v-if="message && !draft" type="error">{{ message }}</v-alert>
      <v-progress-linear v-if="loading" indeterminate />
      <v-table hover>
        <thead>
          <tr>
            <th>排序</th>
            <th>套餐</th>
            <th>积分</th>
            <th>当前售价</th>
            <th v-for="t in tiers" :key="t.key">{{ t.label }}</th>
            <th>状态</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in rows" :key="r.id">
            <td>{{ r.sortOrder }}</td>
            <td class="py-3">
              {{ r.packageName }}
              <div class="text-caption text-medium-emphasis">{{ r.packageCode }}</div>
            </td>
            <td>{{ Number(r.creditsAmount).toLocaleString() }}</td>
            <td>{{ price(r) }}</td>
            <td v-for="t in tiers" :key="t.key">
              <div :class="r[t.key] < 100 ? 'text-primary font-weight-bold' : ''">
                {{ price(r, r[t.key]) }}
              </div>
              <span class="text-caption text-medium-emphasis">{{
                r[t.key] === 100 ? '不打折' : r[t.key] / 10 + ' 折'
              }}</span>
            </td>
            <td>
              <v-chip size="small" :color="r.isActive ? 'success' : 'default'">{{
                r.isActive ? '已上架' : '已下架'
              }}</v-chip>
            </td>
            <td>
              <v-btn
                v-if="user.hasPermission(Permission.MEMBERSHIP_PLAN_WRITE)"
                variant="text"
                color="primary"
                :disabled="loading"
                @click="edit(r)"
                >编辑</v-btn
              >
            </td>
          </tr>
        </tbody></v-table
      >
    </v-card>
    <v-dialog :model-value="!!draft" max-width="560" persistent>
      <v-card v-if="draft" class="pa-2">
        <v-card-title>编辑充值套餐</v-card-title>
        <v-card-text>
          <div class="font-weight-medium">{{ draft.packageName }} · {{ draft.packageCode }}</div>
          <div class="d-flex ga-4 mt-5">
            <v-text-field
              v-model="credits"
              inputmode="numeric"
              label="积分"
              variant="outlined"
              density="compact"
              hide-details="auto"
              :error-messages="validCredits ? [] : ['请输入 1 至 2147483647 的整数']"
            />
            <v-text-field
              v-model="yuan"
              inputmode="decimal"
              label="当前售价（元）"
              variant="outlined"
              density="compact"
              hide-details="auto"
              :error-messages="validPrice ? [] : ['请输入 0.01 至 21474836.47 元，最多两位小数']"
            />
          </div>
          <p class="text-body-2 text-medium-emphasis mt-2 mb-5">
            修改仅对新订单生效。输入 0.1 至 10 折，最多一位小数。10
            表示不打折。特惠套餐按特惠价继续打折，最低实付 ¥0.01。
          </p>
          <div v-for="t in tiers" :key="t.key" class="d-flex align-center ga-4 mb-4">
            <v-text-field
              v-model.number="rates[t.key]"
              :label="t.label"
              type="number"
              min="0.1"
              max="10"
              step="0.1"
              suffix="折"
              variant="outlined"
              density="compact"
              hide-details
              :error="!validRate(rates[t.key])"
            />
            <div style="min-width: 132px" class="text-end">
              {{
                !validPrice
                  ? '—'
                  : validRate(rates[t.key])
                    ? price({ currentPriceCents: cents }, Math.round(rates[t.key] * 10))
                    : '请输入有效折扣'
              }}
            </div>
          </div>
          <div class="d-flex align-center ga-6">
            <v-text-field
              v-model.number="draft.sortOrder"
              type="number"
              min="0"
              label="排序（小值靠前）"
              variant="outlined"
              density="compact"
              hide-details
            /><v-switch v-model="draft.isActive" label="上架" color="primary" hide-details />
          </div>
          <v-alert v-if="message" type="error">{{ message }}</v-alert>
        </v-card-text>
        <v-card-actions
          ><v-spacer /><v-btn
            :disabled="saving"
            @click="
              draft = null;
              message = '';
            "
            >取消</v-btn
          ><v-btn variant="flat" color="primary" :loading="saving" :disabled="!valid" @click="save"
            >保存</v-btn
          ></v-card-actions
        >
      </v-card>
    </v-dialog>
    <v-snackbar v-model="saved" color="success" :timeout="2000">充值套餐已更新</v-snackbar>
  </div>
</template>
<style scoped>
th,
td {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
</style>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import {
  getMembershipPlans,
  getUpgradeOptions,
  type UpgradeQuote,
  type MembershipPlanDto,
  type PureSigningSessionStatus,
} from '@/api/membershipApi';
import SubscribePricing, {
  type PriceDisplay,
  type SubscriptionPlan,
} from '@/components/landing/pricing/components/SubscribePricing.vue';
import MembershipPaymentDialog, {
  OrderInfo,
} from '@/components/zerocut/MembershipPaymentDialog.vue';
import MembershipPureSigningDialog from '@/components/zerocut/MembershipPureSigningDialog.vue';
import SubscriptionSuccessDialog from '@/components/zerocut/SubscriptionSuccessDialog.vue';
import { useMembershipStore } from '@/stores/membershipStore';
import { useSnackbarStore } from '@/stores/snackbarStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';

type Cycle = 'monthly' | 'yearly' | 'one_time_month' | 'one_time_year';

const loading = ref(false);
const rawPlans = ref<MembershipPlanDto[]>([]);
const error = ref<string | null>(null);
const selectedCycle = ref<Cycle>('one_time_month');
const membershipPaymentOpen = ref(false);
const selectedPlanForPayment = ref<MembershipPlanDto | null>(null);
const selectedPlanTitle = ref<string>('');
const membershipSigningOpen = ref(false);
const selectedPlanForSigning = ref<MembershipPlanDto | null>(null);
const selectedSigningTitle = ref<string>('');
const subscriptionSuccessOpen = ref(false);
const successSubscriptionId = ref<number | null>(null);

const snackbarStore = useSnackbarStore();
const membershipStore = useMembershipStore();
const workspaceStore = useWorkspaceStore();
const { t, locale } = useI18n();
const router = useRouter();
const upgradeOptions = ref<UpgradeQuote[]>([]);
const upgrade = ref<UpgradeQuote | null>(null);
const confirming = ref(false);
const checking = ref(false);
const money = (cents: number) => '¥' + (cents / 100).toFixed(2);
const dateText = (time: number) =>
  new Date(time).toLocaleString(locale.value === 'zhHans' ? 'zh-CN' : locale.value);
const eligibleOwner = computed(() => {
  const ws = workspaceStore.currentWorkspace;
  return (ws?.role ?? ws?.currentUserRole) === 'owner';
});
function optionFor(code: string) {
  return upgradeOptions.value.find(
    q =>
      q.planCode === code &&
      q.workspaceId === workspaceStore.currentWorkspaceId &&
      q.fromCode === membershipStore.subscription?.planCode &&
      q.subscriptionId === membershipStore.subscription?.subscriptionId
  );
}
async function confirmUpgrade(plan: MembershipPlanDto, planName: string) {
  const workspaceId = workspaceStore.currentWorkspaceId;
  if (!workspaceId || checking.value) return;
  checking.value = true;
  try {
    const options = await getUpgradeOptions(workspaceId);
    if (workspaceStore.currentWorkspaceId !== workspaceId) return;
    upgradeOptions.value = options;
    const quote = optionFor(plan.code);
    if (!quote) {
      snackbarStore.showWarningMessage(t('zerocut.membership.upgrade.changed'));
      return;
    }
    upgrade.value = quote;
    selectedPlanForPayment.value = plan;
    selectedPlanTitle.value = planName;
    confirming.value = true;
  } catch {
    snackbarStore.showErrorMessage(t('zerocut.membership.upgrade.changed'));
  } finally {
    checking.value = false;
  }
}
function startUpgrade() {
  confirming.value = false;
  if (
    !upgrade.value ||
    upgrade.value.workspaceId !== workspaceStore.currentWorkspaceId ||
    Date.now() >= upgrade.value.expiresAt - 61000
  ) {
    snackbarStore.showWarningMessage(t('zerocut.membership.upgrade.changed'));
    void fetchMembershipPlans();
    return;
  }
  membershipPaymentOpen.value = true;
}

type PriceListTier = 'basic' | 'standard' | 'premium';

type ModeCell = {
  priceYuan: string;
  unitPriceYuanPer100: string;
  discountZhe: string;
};

type TierComparisonRow = {
  tier: string;
  tierKey: PriceListTier;
  oneTime: ModeCell | undefined;
  autoMonthly: ModeCell | undefined;
  oneTimeYear: ModeCell | undefined;
  benefits: string[];
};

const PRICE_LIST_TIER_ORDER: PriceListTier[] = ['basic', 'standard', 'premium'];

function buildModeCell(params: {
  plan: MembershipPlanDto;
  monthlyCredits: number;
  oneTimeMonthlyPlan?: MembershipPlanDto;
}): ModeCell {
  return {
    priceYuan: params.plan.priceYuan,
    discountZhe: params.plan.discountZhe,
    unitPriceYuanPer100: params.plan.unitPriceYuanPer100,
  };
}

const TIER_NAME_KEYS: Record<string, string> = {
  basic: 'zerocut.membership.tiers.basic',
  standard: 'zerocut.membership.tiers.standard',
  premium: 'zerocut.membership.tiers.premium',
};

function formatPlanFeatures(plan: MembershipPlanDto): string[] {
  const sorted = [...(plan.features ?? [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return sorted
    .map(feature => {
      if (feature.i18nKey) {
        return t(feature.i18nKey, feature.i18nParams ?? {});
      }
      if (feature.label) {
        return feature.label;
      }
      return feature.key;
    })
    .filter(Boolean);
}

function formatPrice(
  plan: MembershipPlanDto,
  _allPlans: MembershipPlanDto[]
): string | PriceDisplay {
  if (plan.purchaseMode === 'auto_monthly') {
    if (membershipStore.firstMonthPromoEligible && plan.firstMonthPriceYuan != null) {
      return {
        main: t('zerocut.membership.prices.firstMonth', { price: plan.firstMonthPriceYuan }),
        monthlyEquivalent: t('zerocut.membership.prices.autoRenewal', { price: plan.priceYuan }),
      };
    }
    return t('zerocut.membership.prices.monthly', { price: plan.priceYuan });
  } else if (plan.purchaseMode === 'one_time_month') {
    // One-time monthly: display as "¥XX/月"
    return t('zerocut.membership.prices.monthly', { price: plan.priceYuan });
  } else if (plan.purchaseMode === 'auto_yearly' || plan.purchaseMode === 'one_time_year') {
    // Yearly plans: server pre-computes monthly equivalent and discount %.
    const discount =
      plan.yearlyDiscountPercent != null && plan.yearlyDiscountPercent > 0
        ? t('zerocut.membership.prices.discount', { percent: plan.yearlyDiscountPercent })
        : undefined;
    return {
      main: t('zerocut.membership.prices.yearly', { price: plan.priceYuan }),
      monthlyEquivalent: t('zerocut.membership.prices.monthlyEquivalent', {
        price: plan.monthlyEquivalentYuan ?? plan.priceYuan,
      }),
      discount,
    };
  } else {
    return t('zerocut.membership.prices.oneTime', { price: plan.priceYuan });
  }
}

function formatCredits(monthlyCredits: number): string {
  return t('zerocut.membership.credits.monthly', {
    credits: monthlyCredits.toLocaleString(),
  });
}

function formatYuanPrice(priceYuan: string): string {
  return t('zerocut.membership.priceList.formats.priceYuan', { price: priceYuan });
}

function formatYuanYearly(priceYuan: string): string {
  return t('zerocut.membership.priceList.formats.priceYearly', { price: priceYuan });
}

function formatUnitPricePer100(unitPriceYuanPer100: string): string {
  return t('zerocut.membership.priceList.formats.unitPricePer100', {
    price: unitPriceYuanPer100,
  });
}

function formatDiscountPer100(discountZhe: string): string {
  return t('zerocut.membership.priceList.formats.discountPer100', {
    discount: discountZhe,
  });
}

function getDiscountLabelByUnitPricePer100(plan: MembershipPlanDto): string | undefined {
  const discount = Number(plan.discountZhe ?? '0');
  if (!Number.isFinite(discount) || discount <= 0 || discount >= 10) return undefined;
  return formatDiscountPer100(plan.discountZhe);
}

const priceComparisonRows = computed<TierComparisonRow[]>(() => {
  const tierPlanMap = rawPlans.value.reduce(
    (acc, plan) => {
      if (!acc[plan.tier]) {
        acc[plan.tier] = {};
      }
      acc[plan.tier][plan.purchaseMode] = plan;
      return acc;
    },
    {} as Record<
      PriceListTier,
      Partial<Record<MembershipPlanDto['purchaseMode'], MembershipPlanDto>>
    >
  );

  const rows = PRICE_LIST_TIER_ORDER.map(tier => {
    const oneTimeMonthlyPlan = tierPlanMap[tier]?.one_time_month;
    const oneTimeYearlyPlan = tierPlanMap[tier]?.one_time_year;
    const autoMonthlyPlan = tierPlanMap[tier]?.auto_monthly;

    const samplePlan = oneTimeMonthlyPlan || oneTimeYearlyPlan || autoMonthlyPlan;
    if (!samplePlan) {
      return null;
    }

    const tierName = t(TIER_NAME_KEYS[tier]);
    const monthlyCredits = samplePlan.monthlyCredits;
    const monthlyCreditsText = monthlyCredits.toLocaleString();
    const benefits: string[] = [
      t('zerocut.membership.priceList.benefits.monthlyCredits', { credits: monthlyCreditsText }),
      ...formatPlanFeatures(samplePlan),
    ];

    return {
      tier: tierName,
      tierKey: tier,
      oneTime: oneTimeMonthlyPlan
        ? buildModeCell({ plan: oneTimeMonthlyPlan, monthlyCredits, oneTimeMonthlyPlan })
        : undefined,
      autoMonthly: autoMonthlyPlan
        ? buildModeCell({ plan: autoMonthlyPlan, monthlyCredits, oneTimeMonthlyPlan })
        : undefined,
      oneTimeYear: oneTimeYearlyPlan
        ? buildModeCell({ plan: oneTimeYearlyPlan, monthlyCredits, oneTimeMonthlyPlan })
        : undefined,
      benefits,
    };
  });

  return rows.filter((row): row is TierComparisonRow => row !== null);
});

const displayPlans = computed<SubscriptionPlan[]>(() => {
  const cycleFilterMap: Record<Cycle, string[]> = {
    yearly: ['auto_yearly'],
    monthly: ['auto_monthly'],
    one_time_month: ['one_time_month'],
    one_time_year: ['one_time_year'],
  };

  const allowedModes = cycleFilterMap[selectedCycle.value];
  const filtered = rawPlans.value.filter(p => allowedModes.includes(p.purchaseMode));

  return filtered.map(plan => {
    const quote = optionFor(plan.code);
    const basePrice = formatPrice(plan, rawPlans.value);
    const discountLabel = getDiscountLabelByUnitPricePer100(plan);

    const price: string | PriceDisplay = discountLabel
      ? typeof basePrice === 'string'
        ? { main: basePrice, discount: discountLabel }
        : { ...basePrice, discount: discountLabel }
      : basePrice;

    return {
      planName: t(TIER_NAME_KEYS[plan.tier] ?? 'zerocut.membership.tiers.unknown', {
        tier: plan.tier,
      }),
      price,
      credits: formatCredits(plan.monthlyCredits),
      features: formatPlanFeatures(plan),
      productId: plan.code,
      // Mark as current subscription if matches planCode and membership is still effective
      isCurrentSubscription:
        membershipStore.subscription !== null &&
        membershipStore.subscription.planCode === plan.code &&
        membershipStore.isMembershipEffectiveStatus(membershipStore.subscription.status),
      actionLabel: quote
        ? t('zerocut.membership.upgrade.action', { price: money(quote.amountCents) })
        : undefined,
      isDisabled: checking.value || (isPurchaseBlocked.value && !quote),
      disabledReason: quote ? undefined : (purchaseBlockedReason.value ?? undefined),
    };
  });
});

const hasYearly = computed(() => rawPlans.value.some(p => p.purchaseMode === 'auto_yearly'));
const hasMonthly = computed(() => rawPlans.value.some(p => p.purchaseMode === 'auto_monthly'));
const hasOneTimeMonth = computed(() =>
  rawPlans.value.some(p => p.purchaseMode === 'one_time_month')
);
const hasOneTimeYear = computed(() => rawPlans.value.some(p => p.purchaseMode === 'one_time_year'));

const statusBarState = computed<'none' | 'expired' | 'active'>(() => {
  const sub = membershipStore.subscription;
  if (!sub) return 'none';
  if (sub.status === 'expired') return 'expired';
  if (membershipStore.isMembershipEffectiveStatus(sub.status)) return 'active';
  return 'none';
});

const showCanceledNotice = computed(() => membershipStore.subscription?.status === 'canceled');

const isPurchaseBlocked = computed(() => {
  const sub = membershipStore.subscription;
  if (!sub) return false;
  return sub.status !== 'expired';
});

const formattedExpiryDate = computed(() => {
  const date = membershipStore.expiryDate;
  if (!date) return '';
  return new Date(date).toLocaleDateString(locale.value === 'zhHans' ? 'zh-CN' : locale.value, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
});

const purchaseBlockedReason = computed(() => {
  if (!isPurchaseBlocked.value) return null;
  if (formattedExpiryDate.value) {
    return t('zerocut.membership.actions.purchaseBlockedUntil', {
      date: formattedExpiryDate.value,
    });
  }
  return t('zerocut.membership.actions.purchaseBlocked');
});

const statusBarClass = computed(() => ({
  'status-none': statusBarState.value === 'none',
  'status-expired': statusBarState.value === 'expired',
  'status-active': statusBarState.value === 'active',
}));

const statusBarIcon = computed(() => {
  if (statusBarState.value === 'expired') return 'mdi-account-clock-outline';
  if (statusBarState.value === 'active') return 'mdi-account-check-outline';
  return 'mdi-account-off-outline';
});

const statusBarIconColor = computed(() => {
  if (statusBarState.value === 'active') return 'primary';
  if (statusBarState.value === 'expired') return 'error';
  return undefined;
});

async function fetchMembershipPlans() {
  try {
    loading.value = true;
    error.value = null;

    const [plans] = await Promise.all([getMembershipPlans(), membershipStore.refresh()]);

    rawPlans.value = plans ?? [];
    upgradeOptions.value = [];
    const ws = workspaceStore.currentWorkspaceId;
    const sub = membershipStore.subscription;
    if (
      ws &&
      eligibleOwner.value &&
      sub?.status === 'active' &&
      ['one_time_month', 'one_time_year'].includes(sub.purchaseMode)
    ) {
      const options = await getUpgradeOptions(ws);
      if (ws === workspaceStore.currentWorkspaceId) upgradeOptions.value = options;
    }
  } catch (e: unknown) {
    let message: string | null = null;
    if (e instanceof Error) {
      message = e.message;
    } else if (typeof e === 'object' && e !== null && 'message' in e) {
      const maybeMessage = (e as { message?: unknown }).message;
      if (typeof maybeMessage === 'string') {
        message = maybeMessage;
      }
    }
    error.value = message || t('zerocut.membership.errors.fetchPlansFailed');
    snackbarStore.showErrorMessage(error.value);
  } finally {
    loading.value = false;
  }
}

function handleSubscribe(productId: string, planName: string) {
  const plan = rawPlans.value.find(p => p.code === productId);
  if (!plan) {
    snackbarStore.showErrorMessage(t('zerocut.membership.errors.fetchPlansFailed'));
    return;
  }

  if (optionFor(plan.code)) {
    void confirmUpgrade(plan, planName);
    return;
  }
  upgrade.value = null;
  if (isPurchaseBlocked.value) {
    snackbarStore.showWarningMessage(
      purchaseBlockedReason.value || t('zerocut.membership.actions.purchaseBlocked')
    );
    return;
  }

  if (plan.purchaseMode === 'one_time_month' || plan.purchaseMode === 'one_time_year') {
    selectedPlanForPayment.value = plan;
    selectedPlanTitle.value = planName;
    membershipPaymentOpen.value = true;
    return;
  }

  if (plan.purchaseMode === 'auto_monthly' || plan.purchaseMode === 'auto_yearly') {
    selectedPlanForSigning.value = plan;
    selectedSigningTitle.value = planName;
    membershipSigningOpen.value = true;
    return;
  }

  const cycleName = t(`zerocut.membership.cycles.${selectedCycle.value}`);
  snackbarStore.showInfoMessage(
    t('zerocut.membership.messages.selectedPlan', {
      planName,
      cycle: cycleName,
      productId,
    })
  );
}

function handleMembershipPaymentSuccess(orderInfo: OrderInfo) {
  membershipPaymentOpen.value = false;
  if (upgrade.value) {
    snackbarStore.showSuccessMessage(
      t('zerocut.membership.upgrade.success', { credits: upgrade.value.additionalCredits })
    );
    upgrade.value = null;
    upgradeOptions.value = [];
    selectedPlanForPayment.value = null;
    void fetchMembershipPlans();
    return;
  }
  if (selectedPlanForPayment.value) {
    snackbarStore.showSuccessMessage(
      t('zerocut.membership.messages.selectedPlan', {
        planName: selectedPlanTitle.value || selectedPlanForPayment.value.code,
        cycle: t('zerocut.membership.cycles.one_time'),
        productId: selectedPlanForPayment.value.code,
      })
    );
  }
  selectedPlanForPayment.value = null;
  selectedPlanTitle.value = '';

  // 显示订阅成功弹窗
  if (orderInfo.subscriptionId) {
    successSubscriptionId.value = orderInfo.subscriptionId;
    subscriptionSuccessOpen.value = true;
  } else {
    // 如果没有订阅ID，直接跳转到计划页面
    router.push('/plans-and-billing');
  }
}

function handleMembershipPaymentCancel() {
  membershipPaymentOpen.value = false;
  selectedPlanForPayment.value = null;
  selectedPlanTitle.value = '';
}

function handleMembershipSigningSuccess(status: PureSigningSessionStatus) {
  membershipSigningOpen.value = false;
  const planLabel = selectedSigningTitle.value || selectedPlanForSigning.value?.code || '';
  const suffix = status.subscriptionId ? `（订阅ID：${status.subscriptionId}）` : '';
  snackbarStore.showSuccessMessage(`签约成功：${planLabel}${suffix}`);
  selectedPlanForSigning.value = null;
  selectedSigningTitle.value = '';

  // 显示订阅成功弹窗
  if (status.subscriptionId) {
    successSubscriptionId.value = status.subscriptionId;
    subscriptionSuccessOpen.value = true;
  } else {
    // 如果没有订阅ID，直接跳转到计划页面
    router.push('/plans-and-billing');
  }
}

function handleMembershipSigningCancel() {
  membershipSigningOpen.value = false;
  selectedPlanForSigning.value = null;
  selectedSigningTitle.value = '';
}

// 处理查看订阅详情
function handleSubscriptionSuccessViewDetails() {
  subscriptionSuccessOpen.value = false;
  successSubscriptionId.value = null;
  membershipStore.refresh();
  router.push('/plans-and-billing');
}

// 处理关闭订阅成功弹窗
function handleSubscriptionSuccessClose() {
  subscriptionSuccessOpen.value = false;
  successSubscriptionId.value = null;
  membershipStore.refresh();
}

watch(
  () => workspaceStore.currentWorkspaceId,
  () => {
    confirming.value = false;
    membershipPaymentOpen.value = false;
    upgrade.value = null;
    upgradeOptions.value = [];
    void fetchMembershipPlans();
  }
);
onMounted(fetchMembershipPlans);
</script>

<template>
  <v-container fluid class="pa-0">
    <!-- Membership Status Bar -->
    <v-card class="membership-status-bar mb-4" :class="statusBarClass" variant="flat">
      <v-card-text class="membership-status-content px-5 py-3">
        <!-- Left: icon + info -->
        <div class="status-main">
          <div class="status-icon-wrap" :class="statusBarClass">
            <v-icon :color="statusBarIconColor" size="20">{{ statusBarIcon }}</v-icon>
          </div>

          <div class="status-info">
            <template v-if="statusBarState === 'none'">
              <div class="status-label">{{ t('zerocut.membership.statusBar.noMembership') }}</div>
            </template>
            <template v-else-if="statusBarState === 'expired'">
              <div class="status-label status-label--error">
                {{ t('zerocut.membership.statusBar.expired') }}
              </div>
              <div class="status-sub">
                {{ t('zerocut.membership.statusBar.expiredAt', { date: formattedExpiryDate }) }}
              </div>
            </template>
            <template v-else>
              <div class="status-headline">
                <span class="status-label">
                  {{ membershipStore.tierI18nKey ? t(membershipStore.tierI18nKey) : '' }}
                </span>
                <v-chip
                  size="x-small"
                  color="primary"
                  variant="tonal"
                  class="credits-chip"
                  @click="router.push('/wallet')"
                >
                  <v-icon start size="12">mdi-lightning-bolt</v-icon>
                  {{ membershipStore.availableCredits.toLocaleString() }}
                  {{ t('zerocut.membership.statusBar.creditsUnit') }}
                </v-chip>
              </div>
              <div class="status-sub">
                {{ t('zerocut.membership.statusBar.validUntil', { date: formattedExpiryDate }) }}
              </div>
              <div v-if="showCanceledNotice" class="status-sub status-sub--notice">
                {{ t('zerocut.membership.statusBar.canceledNotice') }}
              </div>
            </template>
          </div>
        </div>

        <!-- Right: actions -->
        <div class="status-actions">
          <v-btn
            v-if="statusBarState === 'active'"
            size="small"
            color="primary"
            variant="tonal"
            class="status-action-btn"
            @click="router.push('/packages')"
          >
            {{ t('zerocut.membership.statusBar.buyCredits') }}
          </v-btn>
          <v-btn
            size="small"
            variant="outlined"
            class="status-action-btn"
            @click="router.push('/plans-and-billing')"
          >
            {{ t('zerocut.membership.statusBar.manageSubscription') }}
          </v-btn>
        </div>
      </v-card-text>
    </v-card>

    <v-card class="section-card mb-6">
      <v-card-text class="d-flex justify-center py-4">
        <v-btn-toggle v-model="selectedCycle" mandatory density="comfortable" color="primary">
          <v-btn v-if="hasOneTimeMonth" value="one_time_month">{{
            t('zerocut.membership.cycles.one_time_month')
          }}</v-btn>
          <v-btn v-if="hasMonthly" value="monthly">{{
            t('zerocut.membership.cycles.monthly')
          }}</v-btn>
          <v-btn v-if="hasOneTimeYear" value="one_time_year">{{
            t('zerocut.membership.cycles.one_time_year')
          }}</v-btn>
          <v-btn v-if="hasYearly" value="yearly">{{ t('zerocut.membership.cycles.yearly') }}</v-btn>
        </v-btn-toggle>
      </v-card-text>
      <v-card-text class="pa-0">
        <SubscribePricing
          embedded
          :plans="displayPlans"
          :loading="loading"
          @subscribe="handleSubscribe"
        />
      </v-card-text>
    </v-card>

    <v-alert v-if="error" type="error" class="mb-4" closable @click:close="error = null">
      {{ error }}
    </v-alert>

    <v-card class="section-card mt-6">
      <v-card-title class="text-h6 font-weight-bold text-center">
        {{ t('zerocut.membership.priceList.title') }}
      </v-card-title>
      <v-card-subtitle class="membership-subtitle text-center">
        {{ t('zerocut.membership.priceList.subtitle') }}
      </v-card-subtitle>
      <v-card-text class="pt-4">
        <v-table class="membership-compare-table" density="comfortable">
          <thead>
            <tr>
              <th class="text-left">{{ t('zerocut.membership.priceList.headers.tier') }}</th>
              <th class="text-left">{{ t('zerocut.membership.priceList.headers.oneTime') }}</th>
              <th class="text-left">{{ t('zerocut.membership.priceList.headers.autoMonthly') }}</th>
              <th class="text-left">{{ t('zerocut.membership.priceList.headers.oneTimeYear') }}</th>
              <th class="text-left">{{ t('zerocut.membership.priceList.headers.benefits') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in priceComparisonRows" :key="row.tierKey">
              <td class="tier-cell">
                <div class="font-weight-bold">{{ row.tier }}</div>
              </td>
              <td class="price-cell">
                <template v-if="row.oneTime">
                  <div class="price-main">{{ formatYuanPrice(row.oneTime.priceYuan) }}</div>
                  <div class="price-sub">
                    {{ formatUnitPricePer100(row.oneTime.unitPriceYuanPer100) }}
                  </div>
                  <div class="price-sub">
                    {{ formatDiscountPer100(row.oneTime.discountZhe) }}
                  </div>
                </template>
                <template v-else>-</template>
              </td>
              <td class="price-cell">
                <template v-if="row.autoMonthly">
                  <div class="price-main">{{ formatYuanPrice(row.autoMonthly.priceYuan) }}</div>
                  <div class="price-sub">
                    {{ formatUnitPricePer100(row.autoMonthly.unitPriceYuanPer100) }}
                  </div>
                  <div class="price-sub">
                    {{ formatDiscountPer100(row.autoMonthly.discountZhe) }}
                  </div>
                </template>
                <template v-else>-</template>
              </td>
              <td class="price-cell">
                <template v-if="row.oneTimeYear">
                  <div class="price-main">{{ formatYuanYearly(row.oneTimeYear.priceYuan) }}</div>
                  <div class="price-sub">
                    {{ formatUnitPricePer100(row.oneTimeYear.unitPriceYuanPer100) }}
                  </div>
                  <div class="price-sub">
                    {{ formatDiscountPer100(row.oneTimeYear.discountZhe) }}
                  </div>
                </template>
                <template v-else>-</template>
              </td>
              <td class="benefits-cell">
                <ul class="benefits-list">
                  <li v-for="(b, idx) in row.benefits" :key="idx">
                    {{ b }}
                  </li>
                </ul>
              </td>
            </tr>
          </tbody>
        </v-table>

        <v-divider class="my-4"></v-divider>
        <div class="text-body-2 membership-subtitle">
          <div class="font-weight-medium mb-2">
            {{ t('zerocut.membership.priceList.notes.title') }}
          </div>
          <ul class="price-list-notes">
            <li>{{ t('zerocut.membership.priceList.notes.monthlyReset') }}</li>
            <li>{{ t('zerocut.membership.priceList.notes.noRollover') }}</li>
            <li>{{ t('zerocut.membership.priceList.notes.yearlyMonthlyQuota') }}</li>
          </ul>
        </div>
      </v-card-text>
    </v-card>

    <v-card
      v-if="!loading && displayPlans.length === 0 && !error"
      class="section-card pa-8 text-center"
      variant="outlined"
    >
      <v-icon size="64" color="grey">mdi-package-variant</v-icon>
      <div class="text-h6 mt-4">{{ t('zerocut.membership.empty.title') }}</div>
      <div class="text-body-2 membership-subtitle mt-2">
        {{ t('zerocut.membership.empty.subtitle') }}
      </div>
    </v-card>

    <v-dialog v-model="confirming" max-width="480">
      <v-card v-if="upgrade" class="pa-3" rounded="lg">
        <v-card-title>{{ t('zerocut.membership.upgrade.title') }}</v-card-title>
        <v-card-text>
          <div class="text-h6 mb-1">
            {{ t(TIER_NAME_KEYS[upgrade.fromTier]) }} → {{ t(TIER_NAME_KEYS[upgrade.tier]) }}
          </div>
          <div class="text-body-2 text-medium-emphasis">
            {{ workspaceStore.currentWorkspace?.name }}
          </div>
          <v-divider class="my-4" />
          <div class="d-flex justify-space-between mb-3">
            <span>{{ t('zerocut.membership.upgrade.prices') }}</span
            ><span
              >{{ money(upgrade.fromPriceCents) }} → {{ money(upgrade.targetPriceCents) }}</span
            >
          </div>
          <div class="d-flex justify-space-between mb-3">
            <span>{{ t('zerocut.membership.upgrade.credits') }}</span
            ><strong>+{{ upgrade.additionalCredits.toLocaleString() }}</strong>
          </div>
          <p class="text-body-2 text-medium-emphasis">
            {{ t('zerocut.membership.upgrade.expires', { date: dateText(upgrade.periodEnd) }) }}
          </p>
          <p class="text-body-2 text-medium-emphasis mt-2">
            {{ t('zerocut.membership.upgrade.term', { date: dateText(upgrade.termEnd) }) }}
          </p>
          <p v-if="upgrade.purchaseMode === 'one_time_year'" class="text-body-2 mt-2">
            {{
              t('zerocut.membership.upgrade.annual', {
                credits: selectedPlanForPayment?.monthlyCredits,
              })
            }}
          </p>
          <v-divider class="my-4" />
          <div class="d-flex justify-space-between align-center">
            <span>{{ t('zerocut.membership.upgrade.due') }}</span
            ><strong class="text-h5 text-primary">{{ money(upgrade.amountCents) }}</strong>
          </div>
        </v-card-text>
        <v-card-actions
          ><v-spacer /><v-btn @click="confirming = false">{{ t('common.cancel') }}</v-btn
          ><v-btn color="primary" variant="flat" @click="startUpgrade">{{
            t('zerocut.membership.upgrade.pay')
          }}</v-btn></v-card-actions
        >
      </v-card>
    </v-dialog>
    <MembershipPaymentDialog
      :upgrade="upgrade"
      v-model:open="membershipPaymentOpen"
      :membership-plan="selectedPlanForPayment"
      :title="selectedPlanTitle"
      @success="handleMembershipPaymentSuccess"
      @cancel="handleMembershipPaymentCancel"
    />

    <MembershipPureSigningDialog
      v-model:open="membershipSigningOpen"
      :membership-plan="selectedPlanForSigning"
      :title="selectedSigningTitle"
      @success="handleMembershipSigningSuccess"
      @cancel="handleMembershipSigningCancel"
    />

    <!-- 订阅成功弹窗 -->
    <SubscriptionSuccessDialog
      v-model="subscriptionSuccessOpen"
      :subscription-id="successSubscriptionId"
      :workspace-id="workspaceStore.currentWorkspaceId"
      @view-details="handleSubscriptionSuccessViewDetails"
      @close="handleSubscriptionSuccessClose"
    />
  </v-container>
</template>

<style scoped lang="scss">
.section-card {
  background: rgb(var(--v-theme-surface));
}

.membership-status-bar {
  border-radius: 12px;
  overflow: hidden;

  &.status-none {
    background: rgba(var(--v-theme-on-surface), 0.03);
    border: 1px solid rgba(var(--v-theme-on-surface), 0.1);
  }

  &.status-expired {
    background: rgba(var(--v-theme-error), 0.06);
    border: 1px solid rgba(var(--v-theme-error), 0.2);
  }

  &.status-active {
    background: linear-gradient(
      135deg,
      rgba(var(--v-theme-primary), 0.07) 0%,
      rgba(var(--v-theme-primary), 0.03) 100%
    );
    border: 1px solid rgba(var(--v-theme-primary), 0.18);
  }
}

.membership-status-content {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.status-main {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  flex: 1;
}

.status-info {
  min-width: 0;
  flex: 1;
}

.status-headline {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
}

.status-icon-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  flex-shrink: 0;

  &.status-none {
    background: rgba(var(--v-theme-on-surface), 0.06);
  }

  &.status-expired {
    background: rgba(var(--v-theme-error), 0.12);
  }

  &.status-active {
    background: rgba(var(--v-theme-primary), 0.1);
  }
}

.status-label {
  font-size: 0.9375rem;
  font-weight: 600;
  line-height: 1.3;
  color: rgba(var(--v-theme-on-surface), 0.9);

  &--error {
    color: rgb(var(--v-theme-error));
  }
}

.status-sub {
  font-size: 0.75rem;
  margin-top: 2px;
  color: rgba(var(--v-theme-on-surface), 0.55);

  &--notice {
    color: rgba(var(--v-theme-warning), 0.92);
  }
}

.credits-chip {
  cursor: pointer;
  font-weight: 600;
  letter-spacing: 0;
  max-width: 100%;

  &:hover {
    opacity: 0.85;
  }
}

.membership-subtitle {
  color: rgba(var(--v-theme-on-surface), 0.72);
}

.price-list-notes {
  margin: 0;
  padding-left: 18px;
}

.membership-compare-table {
  width: 100%;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  border-radius: 12px;
  overflow: hidden;
}

.membership-compare-table thead th {
  background: rgba(var(--v-theme-on-surface), 0.045);
  color: rgba(var(--v-theme-on-surface), 0.9);
  font-weight: 800;
  border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  padding: 12px 14px;
}

.membership-compare-table thead th:not(:last-child) {
  border-right: 1px solid rgba(var(--v-theme-on-surface), 0.08);
}

.membership-compare-table tbody td {
  color: rgba(var(--v-theme-on-surface), 0.86);
  border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  padding: 12px 14px;
  vertical-align: top;
}

.membership-compare-table tbody td:not(:last-child) {
  border-right: 1px solid rgba(var(--v-theme-on-surface), 0.06);
}

.membership-compare-table tbody tr:nth-child(even) td {
  background: rgba(var(--v-theme-on-surface), 0.02);
}

.tier-cell {
  min-width: 120px;
}

.price-cell {
  min-width: 140px;
}

.price-main {
  font-weight: 800;
  color: rgba(var(--v-theme-on-surface), 0.92);
  white-space: nowrap;
}

.price-sub {
  margin-top: 4px;
  font-size: 0.875rem;
  color: rgba(var(--v-theme-on-surface), 0.72);
}

.benefits-cell {
  min-width: 280px;
}

.benefits-list {
  margin: 0;
  padding-left: 18px;
  color: rgba(var(--v-theme-on-surface), 0.82);
}

.benefits-list li {
  margin-bottom: 6px;
}

.benefits-list li:last-child {
  margin-bottom: 0;
}

.status-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.status-action-btn {
  white-space: nowrap;
}

@media (max-width: 768px) {
  .membership-status-content {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
    padding: 12px 16px !important;
  }

  .status-actions {
    width: 100%;
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }

  .status-action-btn {
    width: 100%;
    min-height: 36px;
  }

  .status-sub {
    word-break: break-word;
  }
}
</style>

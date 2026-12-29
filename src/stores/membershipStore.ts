import { defineStore } from 'pinia';
import { computed, ref } from 'vue';

import { getCurrentSubscription, type SubscriptionDetails } from '@/api/membershipApi';
import { getWalletInfo, type WalletInfo } from '@/api/walletApi';
import { useWorkspaceStore } from '@/stores/workspaceStore';

export const useMembershipStore = defineStore('membership', () => {
  const subscription = ref<SubscriptionDetails | null>(null);
  const firstMonthPromoEligible = ref(false);
  const walletInfo = ref<WalletInfo | null>(null);
  const loading = ref(false);
  const initialized = ref(false);

  const effectiveMembershipStatuses = new Set<SubscriptionDetails['status']>([
    'active',
    'past_due',
    'canceled',
  ]);

  const isMembershipEffectiveStatus = (
    status: SubscriptionDetails['status'] | null | undefined
  ): boolean => {
    if (!status) return false;
    return effectiveMembershipStatuses.has(status);
  };

  // Backward-compatible field name, now means "has effective membership entitlement".
  const hasActiveSubscription = computed(() =>
    isMembershipEffectiveStatus(subscription.value?.status)
  );
  const isExpired = computed(() => subscription.value?.status === 'expired');
  const availableCredits = computed(() => walletInfo.value?.availableCredits ?? 0);
  const expiryDate = computed(
    () => subscription.value?.termEndAt ?? subscription.value?.currentPeriodEndAt ?? null
  );
  const tierI18nKey = computed(() =>
    subscription.value ? `zerocut.membership.tiers.${subscription.value.tier}` : null
  );

  let generation = 0;
  let pending: Promise<void> | undefined;
  let loadedWorkspace: string | null = null;
  async function initialize() {
    const workspace = useWorkspaceStore();
    const id = workspace.currentWorkspaceId;
    if (id === loadedWorkspace && pending) return pending;
    if (id === loadedWorkspace && initialized.value) return;
    const request = ++generation;
    loadedWorkspace = id;
    initialized.value = false;
    subscription.value = null;
    firstMonthPromoEligible.value = false;
    walletInfo.value = null;
    loading.value = true;
    pending = (async () => {
      if (!id) return;
      const me = await getCurrentSubscription(id);
      if (request !== generation || id !== workspace.currentWorkspaceId) return;
      subscription.value = me.subscription;
      firstMonthPromoEligible.value = me.firstMonthPromoEligible;
      if (isMembershipEffectiveStatus(me.subscription?.status)) {
        const info = await getWalletInfo(id);
        if (request === generation && id === workspace.currentWorkspaceId) walletInfo.value = info;
      }
      if (request === generation && id === workspace.currentWorkspaceId) initialized.value = true;
    })();
    try {
      await pending;
    } finally {
      if (request === generation) {
        loading.value = false;
        pending = undefined;
      }
    }
  }

  async function refresh() {
    initialized.value = false;
    await initialize();
  }

  return {
    subscription,
    firstMonthPromoEligible,
    walletInfo,
    loading,
    initialized,
    hasActiveSubscription,
    isExpired,
    availableCredits,
    expiryDate,
    tierI18nKey,
    isMembershipEffectiveStatus,
    initialize,
    refresh,
  };
});

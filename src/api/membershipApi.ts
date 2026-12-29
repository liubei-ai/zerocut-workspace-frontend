import client from './api2client';

/**
 * Backend DTO interface (matches server-side)
 */
export interface MembershipPlanDto {
  code: string;
  name: string;
  tier: 'basic' | 'standard' | 'premium';
  purchaseMode: 'auto_monthly' | 'auto_yearly' | 'one_time_month' | 'one_time_year';
  priceCents: number;
  currency: string;
  monthlyCredits: number;
  billingIntervalMonths: number;
  isActive: boolean;
  wechatPapayPlanId?: string;
  features: IMembershipPlanFeature[];
  // Pre-formatted display strings from server (frontend never does math).
  priceYuan: string;
  firstMonthPriceYuan?: string;
  monthlyEquivalentYuan?: string;
  yearlyDiscountPercent?: number;
  discountZhe: string;
  unitPriceYuanPer100: string;
  baseUnitPriceYuanPer100: string;
}

export interface IMembershipPlanFeature {
  key: string;
  i18nKey?: string;
  i18nParams?: Record<string, any>;
  label?: string;
  description?: string;
  value: number | string | boolean;
  unit?: string;
  icon?: string;
  group?: string;
  highlight?: boolean;
  order?: number;
}

export interface CreateMembershipPaymentOrderParams {
  planCode: string;
  totalAmountCents: number;
  workspaceId: string;
}

export interface CreateMembershipPaymentOrderResponse {
  codeUrl: string;
  outTradeNo: string;
}

export interface CreateSigningSessionParams {
  workspaceId: string;
  planCode: string;
  displayAccountName?: string;
}

export interface PureSigningSessionResponse {
  signingSessionId: string;
  entrustwebUrl: string;
  createdAt: string;
  expiresAt: string;
}

export interface PureSigningSessionStatus {
  status: 'signing' | 'signed' | 'active' | 'failed' | 'expired';
  contractId: string | null;
  subscriptionId: number | null;
  latestOrderNo: string | null;
  latestOrderStatus: 'created' | 'processing' | 'success' | 'failed' | null;
  failCode: string | null;
  failMessage: string | null;
}

export type SubscriptionStatus =
  | 'draft'
  | 'signing'
  | 'active'
  | 'past_due'
  | 'canceled'
  | 'expired';

export interface SubscriptionDetails {
  subscriptionId: number;
  planCode: string;
  tier: 'basic' | 'standard' | 'premium';
  purchaseMode: 'one_time_month' | 'auto_monthly' | 'auto_yearly' | 'one_time_year';
  status: SubscriptionStatus;
  autoRenew: boolean;
  termStartAt: string | null;
  termEndAt: string | null;
  currentPeriodStartAt: string | null;
  currentPeriodEndAt: string | null;
  monthlyQuota: number;
  remainingInCurrentPeriod: number;
  nextBillingAt: string | null;
}

/**
 * GET /subscriptions/me 响应包装：包含当前订阅与账户级首月折扣资格。
 * firstMonthPromoEligible 用于前端决定 UI 上是否展示首月优惠价。
 */
export interface SubscriptionMe {
  subscription: SubscriptionDetails | null;
  firstMonthPromoEligible: boolean;
}

/**
 * Get all membership plans
 * @param activeOnly - Only return active plans (default true)
 */
export async function getMembershipPlans() {
  const response = await client.get<MembershipPlanDto[]>('/subscriptions/membership-plans');
  return response.data;
}

/**
 * Purchase one-time subscription (monthly or yearly)
 * Uses new unified endpoint that supports both purchase modes
 */
export async function purchaseOneTimeSubscription(params: {
  planCode: string;
  totalAmountCents: number;
  workspaceId: string;
}) {
  const response = await client.post<{
    codeUrl: string;
    outTradeNo: string;
    subscriptionId: number;
    expiresAt: string;
  }>('/subscriptions/purchase', params);
  return response.data;
}

/**
 * Close one-time subscription order
 * Used when user closes payment dialog or QR expires
 */
export async function closeOneTimeOrder(outTradeNo: string, workspaceId: string) {
  await client.post('/subscriptions/close-order', { outTradeNo, workspaceId });
}

/**
 * Close signing session
 * Called when user closes signing dialog without completing contract
 */
export async function closeSigningSession(signingSessionId: string, workspaceId: string) {
  await client.post('/subscriptions/close-signing-session', { signingSessionId, workspaceId });
}

export interface JsapiPayParams {
  appId: string;
  timeStamp: string;
  nonceStr: string;
  package: string;
  signType: 'RSA';
  paySign: string;
}

export interface PurchaseOneTimeJsapiResponse {
  jsapiParams: JsapiPayParams;
  outTradeNo: string;
  subscriptionId: number;
  expiresAt: string;
}

export async function purchaseOneTimeSubscriptionJsapi(params: {
  planCode: string;
  totalAmountCents: number;
  workspaceId: string;
}) {
  const response = await client.post<PurchaseOneTimeJsapiResponse>(
    '/subscriptions/purchase-jsapi',
    params
  );
  return response.data;
}

export async function createSigningSessionPure(params: CreateSigningSessionParams) {
  const response = await client.post<PureSigningSessionResponse>(
    '/subscriptions/signing-sessions-pure',
    params
  );
  return response.data;
}

export async function getSigningSessionPureStatus(sessionId: string, workspaceId: string) {
  const response = await client.get<PureSigningSessionStatus>(
    `/subscriptions/signing-sessions-pure/${sessionId}`,
    {
      params: { workspaceId },
    }
  );
  return response.data;
}

export async function getCurrentSubscription(workspaceId: string) {
  const response = await client.get<SubscriptionMe>('/subscriptions/me', {
    params: { workspaceId },
  });
  return response.data;
}

export async function cancelSubscription(params: {
  workspaceId: string;
  subscriptionId: number;
  reason?: string;
}) {
  const response = await client.post<SubscriptionDetails>(
    `/subscriptions/${params.subscriptionId}/cancel`,
    {
      workspaceId: params.workspaceId,
      reason: params.reason,
    }
  );
  return response.data;
}

export interface UpgradeQuote {
  subscriptionId: number;
  workspaceId: string;
  fromCode: string;
  planCode: string;
  fromTier: MembershipPlanDto['tier'];
  tier: MembershipPlanDto['tier'];
  purchaseMode: 'one_time_month' | 'one_time_year';
  fromPriceCents: number;
  targetPriceCents: number;
  amountCents: number;
  additionalCredits: number;
  quotedAt: number;
  expiresAt: number;
  termEnd: number;
  periodEnd: number;
}

export async function getUpgradeOptions(workspaceId: string) {
  return (
    await client.get<UpgradeQuote[]>('/subscriptions/upgrade/options', { params: { workspaceId } })
  ).data;
}

export async function createUpgrade<C extends 'native' | 'jsapi'>(q: UpgradeQuote, channel: C) {
  const {
    workspaceId,
    subscriptionId,
    fromCode,
    planCode,
    amountCents,
    additionalCredits,
    quotedAt,
  } = q;
  type Order = C extends 'jsapi'
    ? PurchaseOneTimeJsapiResponse
    : Awaited<ReturnType<typeof purchaseOneTimeSubscription>>;
  return (
    await client.post<Order>('/subscriptions/upgrade', {
      workspaceId,
      subscriptionId,
      fromCode,
      planCode,
      amountCents,
      additionalCredits,
      quotedAt,
      channel,
    })
  ).data;
}
export async function getUpgradeStatus(workspaceId: string, orderNo: string) {
  return (
    await client.get<{ trade_state: string }>(
      '/subscriptions/upgrade/orders/' + encodeURIComponent(orderNo),
      { params: { workspaceId } }
    )
  ).data;
}

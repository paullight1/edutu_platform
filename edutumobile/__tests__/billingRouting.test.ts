import {
  createBachsCheckoutStarter,
  getPaymentRail,
  isBachsCheckoutEnabled,
  requestBachsCheckout,
  requestBachsPortalSession,
  visibleBillingPlans,
  webProductKeyForPlan,
  webProductKeyForCredit,
  nativePackageForPlan,
  nativeProductIdForPlan,
} from '../lib/billingRouting';

const enabledConfig = {
  enabled: true,
  apiBaseUrl: 'https://api.edutu.org',
};

describe('Bachs web billing requests', () => {
  it('posts only a server-owned product key to the authenticated checkout endpoint', async () => {
    const request = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        checkoutUrl: 'https://checkout.bachs.io/session/session-123',
        intentId: 'intent-123',
        expiresAt: '2026-08-11T12:00:00.000Z',
      }),
    });

    await expect(requestBachsCheckout({
      accessToken: 'clerk-session-token',
      productKey: 'pro_monthly_pass',
      idempotencyKey: 'd6ef9070-9172-4c4c-9c8b-1a0aef78c214',
      config: enabledConfig,
      request,
    })).resolves.toEqual({
      checkoutUrl: 'https://checkout.bachs.io/session/session-123',
      intentId: 'intent-123',
      expiresAt: '2026-08-11T12:00:00.000Z',
    });

    expect(request).toHaveBeenCalledWith('https://api.edutu.org/billing/consumer-checkout', {
      method: 'POST',
      signal: expect.any(AbortSignal),
      headers: {
        Authorization: 'Bearer clerk-session-token',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'd6ef9070-9172-4c4c-9c8b-1a0aef78c214',
      },
      body: JSON.stringify({ productKey: 'pro_monthly_pass', returnSurface: 'web' }),
    });
  });

  it('reuses a retry key for one product, scopes it to the user, and replaces expired attempts', async () => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const result = { expiresAt, intentId: 'intent', checkoutUrl: 'https://checkout.bachs.io/session/test' };
    const requestCheckout = jest.fn()
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce({ ...result, expiresAt: new Date(Date.now() - 1000).toISOString() })
      .mockResolvedValue(result);
    let sequence = 0;
    const start = createBachsCheckoutStarter(requestCheckout, () => String(++sequence));
    const input = { accessToken: 'token', productKey: 'pro_monthly_pass' };
    await expect(start('user-a', input)).rejects.toThrow('Network error');
    await start('user-a', input);
    await start('user-a', input);
    await start('user-a', { ...input, productKey: 'lite_monthly_pass' });
    await start('user-b', input);
    expect(requestCheckout.mock.calls.map(([attempt]) => attempt.idempotencyKey)).toEqual(['1', '1', '2', '3', '4']);
  });

  it('uses an authenticated portal-session endpoint and rejects a non-Bachs destination', async () => {
    const request = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ url: 'https://evil.example/portal/session-123' }),
    });

    await expect(requestBachsPortalSession({
      accessToken: 'clerk-session-token',
      config: enabledConfig,
      request,
    })).rejects.toThrow('approved Bachs portal URL');

    expect(request).toHaveBeenCalledWith('https://api.edutu.org/billing/portal-session', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer clerk-session-token',
        'Content-Type': 'application/json',
      },
    });
  });

  it('keeps Bachs disabled unless its public launch flag is exactly true', async () => {
    const request = jest.fn();

    expect(isBachsCheckoutEnabled({})).toBe(false);
    await expect(requestBachsCheckout({
      accessToken: 'clerk-session-token',
      productKey: 'pro_monthly_pass',
      idempotencyKey: 'd6ef9070-9172-4c4c-9c8b-1a0aef78c214',
      config: { ...enabledConfig, enabled: false },
      request,
    })).rejects.toThrow('Payments are not ready');
    expect(request).not.toHaveBeenCalled();
  });
});

describe('mobile billing rail selection', () => {
  it('keeps iOS and Android digital goods on RevenueCat while web uses Bachs', () => {
    expect(getPaymentRail('ios')).toBe('revenuecat');
    expect(getPaymentRail('android')).toBe('revenuecat');
    expect(getPaymentRail('web')).toBe('bachs');
  });

  it('hides the weekly native offer until RevenueCat returns the verified weekly product', () => {
    expect(visibleBillingPlans('ios', [
      { product: { identifier: 'edutu_pro_monthly_v1' } },
      { product: { identifier: 'edutu_pro_yearly_v1' } },
    ])).toEqual(['monthly', 'yearly']);

    expect(visibleBillingPlans('android', [
      { product: { identifier: 'edutu_pro_v1:weekly-auto' } },
      { product: { identifier: 'edutu_pro_v1:monthly-auto' } },
      { product: { identifier: 'edutu_pro_v1:yearly-auto' } },
    ])).toEqual(['monthly', 'weekly', 'yearly']);
  });

  it.each(['lite', 'pro', 'scholar'] as const)('matches all %s store bindings without trusting package labels', tier => {
    for (const period of ['weekly', 'monthly', 'yearly'] as const) {
      const apple = { identifier: `${tier}_${period}`, product: { identifier: `edutu_${tier}_${period}_v1` } };
      const play = { identifier: `${tier}_${period}`, product: { identifier: `edutu_${tier}_v1:${period}-auto` } };
      const generic = { identifier: `${tier}_${period}`, product: { identifier: period } };
      const candidates = [generic, apple, play];
      expect(nativeProductIdForPlan(period, tier, 'ios')).toBe(apple.product.identifier);
      expect(nativeProductIdForPlan(period, tier, 'android')).toBe(play.product.identifier);
      expect(nativePackageForPlan(period, candidates, tier, 'ios')).toBe(apple);
      expect(nativePackageForPlan(period, candidates, tier, 'android')).toBe(play);
      expect(nativePackageForPlan(period, [generic], tier, 'ios')).toBeUndefined();
    }
  });

  it('rejects another tier, another base plan and web as a native product', () => {
    const candidates = [
      { identifier: 'lite_monthly', product: { identifier: 'edutu_pro_monthly_v1' } },
      { identifier: 'lite_monthly', product: { identifier: 'edutu_lite_v1:yearly-auto' } },
    ];
    expect(nativePackageForPlan('monthly', candidates, 'lite', 'ios')).toBeUndefined();
    expect(nativePackageForPlan('monthly', candidates, 'lite', 'android')).toBeUndefined();
    expect(nativePackageForPlan('monthly', candidates, 'lite', 'web')).toBeUndefined();
  });

  it('maps web plans and credit purchases to fixed server product keys', () => {
    expect(webProductKeyForPlan('weekly')).toBe('pro_weekly_pass');
    expect(webProductKeyForPlan('monthly')).toBe('pro_monthly_pass');
    expect(webProductKeyForPlan('yearly')).toBe('pro_yearly_pass');
    expect(webProductKeyForCredit('credits_medium')).toBe('credits_medium');
    expect(() => webProductKeyForCredit('credits_admin_override')).toThrow('Unknown credit product');
  });
});

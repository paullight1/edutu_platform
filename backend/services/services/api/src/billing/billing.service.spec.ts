import { BadRequestException, NotFoundException } from "@nestjs/common";
import { createHmac } from "crypto";
import { PgDialect } from "drizzle-orm/pg-core";
import { BillingService } from "./billing.service";
import { SettingsService } from "../settings/settings.service";
import { DEFAULT_ADMIN_SETTINGS } from "../settings/settings.dto";
import { db } from "../db";
import type { CreditPurchaseService } from "./credit-purchase.service";

// Settings stub: hand the service the default (NGN) pricing config.
const settingsStub = {
  getSettings: async () => ({
    success: true,
    source: "database" as const,
    settings: DEFAULT_ADMIN_SETTINGS,
  }),
} as unknown as SettingsService;

const PRO_SINCE_ISO = new Date(
  Date.now() - 30 * 24 * 3600 * 1000,
).toISOString();
// Always in the future so isPro stays true regardless of when tests run.
const PRO_EXPIRES_ISO = new Date(
  Date.now() + 30 * 24 * 3600 * 1000,
).toISOString();

describe("BillingService", () => {
  const originalEnv = {
    PAYSTACK_SECRET_KEY: process.env.PAYSTACK_SECRET_KEY,
    BILLING_PUBLIC_URL: process.env.BILLING_PUBLIC_URL,
    FRONTEND_URL: process.env.FRONTEND_URL,
    ADMIN_URL: process.env.ADMIN_URL,
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    BACHS_WEBHOOK_SECRET: process.env.BACHS_WEBHOOK_SECRET,
  };

  afterEach(() => {
    process.env.PAYSTACK_SECRET_KEY = originalEnv.PAYSTACK_SECRET_KEY;
    process.env.BILLING_PUBLIC_URL = originalEnv.BILLING_PUBLIC_URL;
    process.env.FRONTEND_URL = originalEnv.FRONTEND_URL;
    process.env.ADMIN_URL = originalEnv.ADMIN_URL;
    process.env.SUPABASE_URL = originalEnv.SUPABASE_URL;
    process.env.SUPABASE_SERVICE_ROLE_KEY =
      originalEnv.SUPABASE_SERVICE_ROLE_KEY;
    process.env.BACHS_WEBHOOK_SECRET = originalEnv.BACHS_WEBHOOK_SECRET;
    jest.restoreAllMocks();
  });

  it("limits Play sandbox verification to allowlisted subjects and their sandbox subscriptions", async () => {
    const env = jest.replaceProperty(process, "env", {
      ...process.env,
      BILLING_PLAY_SANDBOX_TESTER_SUBJECTS: "user_tester, user_other",
    });
    const rows = [
      {
        productId: "edutu_pro_v1:monthly-auto",
        expiresAt: "2026-11-09 02:31:47.516+00",
      },
    ];
    const execute = jest
      .spyOn(db, "execute")
      .mockResolvedValue({ rows } as never);
    const service = new BillingService(settingsStub);

    await expect(
      service.getSandboxPlaySubscriptions("user_outside"),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(execute).not.toHaveBeenCalled();
    await expect(
      service.getSandboxPlaySubscriptions("user_tester"),
    ).resolves.toEqual({
      subscriptions: [
        {
          productId: "edutu_pro_v1:monthly-auto",
          expiresAt: "2026-11-09T02:31:47.516Z",
        },
      ],
    });
    const statement = execute.mock.calls[0][0];
    if (typeof statement === "string")
      throw new Error("Expected a bound SQL query");
    const query = new PgDialect().sqlToQuery(statement.getSQL());
    expect(query.params).toEqual(["user_tester"]);
    expect(query.sql).toContain("subscription.environment = 'sandbox'");
    expect(query.sql).toContain("subscription.provider_store = 'PLAY_STORE'");
    expect(query.sql).toContain("subscription.current_period_end > now()");

    env.replaceValue({
      ...process.env,
      BILLING_PLAY_SANDBOX_TESTER_SUBJECTS: "",
    });
    await expect(
      service.getSandboxPlaySubscriptions("user_tester"),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  function createSupabaseMock() {
    const profileResult = {
      data: {
        is_pro: true,
        pro_since: PRO_SINCE_ISO,
        pro_expires_at: PRO_EXPIRES_ISO,
        // profiles.credits is the real authoritative balance column
        // (there is no credits_balance column in the live DB).
        credits: 1200,
      },
      error: null,
    };

    const entitlementResult = {
      data: [
        {
          feature_key: "pro",
          expires_at: PRO_EXPIRES_ISO,
          status: "active",
        },
      ],
      error: null,
    };

    const subscriptionResult = {
      data: {
        status: "active",
        current_period_end: PRO_EXPIRES_ISO,
      },
      error: null,
    };

    const transactionResult = {
      data: [
        {
          id: "txn-1",
          provider: "paystack",
          provider_reference: "ref_123",
          type: "credit_topup",
          amount: 1000,
          currency: "NGN",
          status: "completed",
          metadata: { feature: "api_credits" },
          created_at: "2026-06-22T10:00:00.000Z",
        },
      ],
      error: null,
    };

    const createQuery = (result: any) => ({
      select: () => createQuery(result),
      in: () => createQuery(result),
      eq: () => createQuery(result),
      order: () => createQuery(result),
      limit: () => createQuery(result),
      maybeSingle: () => Promise.resolve(result),
      then: (
        resolve: (value: any) => unknown,
        reject: (reason?: unknown) => unknown,
      ) => Promise.resolve(result).then(resolve, reject),
    });

    return {
      from: (table: string) => {
        switch (table) {
          case "profiles":
            return createQuery(profileResult);
          case "billing_entitlements":
            return createQuery(entitlementResult);
          case "billing_subscriptions":
            return createQuery(subscriptionResult);
          case "billing_transactions":
            return createQuery(transactionResult);
          default:
            return createQuery({ data: [], error: null });
        }
      },
    };
  }

  // ─── Subscription-renewal webhook harness ────────────────────────────────
  // Captures every write the webhook makes so the tests can assert the exact
  // expiry that landed in each of the three tables that must agree.
  type WebhookWrites = {
    entitlement: any;
    subscription: any;
    profile: any;
  };

  function createWebhookSupabaseMock(existingEntitlement: any) {
    const writes: WebhookWrites = {
      entitlement: null,
      subscription: null,
      profile: null,
    };

    // Read chain for the pre-existing entitlement (select→eq→eq→maybeSingle).
    const readQuery = (result: any): any => ({
      select: () => readQuery(result),
      eq: () => readQuery(result),
      maybeSingle: () => Promise.resolve(result),
    });

    const supabase = {
      from: (table: string) => {
        if (table === "billing_entitlements") {
          return {
            ...readQuery({ data: existingEntitlement, error: null }),
            upsert: (row: any) => {
              writes.entitlement = row;
              return Promise.resolve({ data: null, error: null });
            },
          };
        }
        if (table === "billing_subscriptions") {
          return {
            upsert: (row: any) => {
              writes.subscription = row;
              return Promise.resolve({ data: null, error: null });
            },
          };
        }
        if (table === "profiles") {
          return {
            update: (row: any) => {
              writes.profile = row;
              return { eq: () => Promise.resolve({ data: null, error: null }) };
            },
          };
        }
        return {
          upsert: () => Promise.resolve({ data: null, error: null }),
        };
      },
    };

    return { supabase, writes };
  }

  // Drives handlePaystackWebhook with a correctly signed charge.success body.
  async function runRenewalWebhook(options: {
    plan: string;
    existingEntitlement: any;
  }) {
    process.env.PAYSTACK_SECRET_KEY = "sk_test_123";
    const payload = {
      event: "charge.success",
      data: {
        reference: "ref_renewal_1",
        amount: 650000,
        currency: "NGN",
        customer: { customer_code: "CUS_1" },
        metadata: { user_id: "user-1", plan: options.plan, feature: "pro" },
      },
    };
    const rawBody = Buffer.from(JSON.stringify(payload));
    const signature = createHmac("sha512", "sk_test_123")
      .update(rawBody)
      .digest("hex");

    const { supabase, writes } = createWebhookSupabaseMock(
      options.existingEntitlement,
    );
    const service = new BillingService(settingsStub);
    (service as any).supabase = supabase;

    const result = await service.handlePaystackWebhook(
      rawBody,
      payload,
      signature,
    );
    return { result, writes };
  }

  it("EXTENDS an existing entitlement on renewal instead of resetting it", async () => {
    // 300 days of paid time left — a monthly renewal must land at 300 + 31,
    // not at 31. This is the money-losing regression this test exists for.
    const existingExpiry = new Date(Date.now() + 300 * 24 * 3600 * 1000);
    const { result, writes } = await runRenewalWebhook({
      plan: "monthly",
      existingEntitlement: {
        status: "active",
        expires_at: existingExpiry.toISOString(),
      },
    });

    expect(result).toMatchObject({ received: true });

    const granted = new Date(writes.entitlement.expires_at);
    const addedDays = Math.round(
      (granted.getTime() - existingExpiry.getTime()) / (24 * 3600 * 1000),
    );
    expect(addedDays).toBe(31);
    // Sanity: nowhere near the "reset to now + 31" the bug produced.
    const daysFromNow = Math.round(
      (granted.getTime() - Date.now()) / (24 * 3600 * 1000),
    );
    expect(daysFromNow).toBe(331);

    // All three writes must carry the same extended expiry.
    expect(writes.subscription.current_period_end).toBe(
      writes.entitlement.expires_at,
    );
    expect(writes.profile.pro_expires_at).toBe(writes.entitlement.expires_at);
    expect(writes.profile.is_pro).toBe(true);
  });

  it("extends a weekly renewal by exactly 7 days from the remaining expiry", async () => {
    const existingExpiry = new Date(Date.now() + 10 * 24 * 3600 * 1000);
    const { writes } = await runRenewalWebhook({
      plan: "weekly",
      existingEntitlement: {
        status: "active",
        expires_at: existingExpiry.toISOString(),
      },
    });

    const addedDays = Math.round(
      (new Date(writes.entitlement.expires_at).getTime() -
        existingExpiry.getTime()) /
        (24 * 3600 * 1000),
    );
    expect(addedDays).toBe(7);
  });

  it("grants a yearly plan 366 days from now for a first-time subscriber", async () => {
    const { writes } = await runRenewalWebhook({
      plan: "yearly",
      existingEntitlement: null,
    });

    const daysFromNow = Math.round(
      (new Date(writes.entitlement.expires_at).getTime() - Date.now()) /
        (24 * 3600 * 1000),
    );
    expect(daysFromNow).toBe(366);
  });

  it("ignores expired or revoked entitlements and grants from now", async () => {
    // Revoked row that still carries a future expires_at — dead time must not
    // be resurrected, so the grant is measured from now.
    const { writes } = await runRenewalWebhook({
      plan: "monthly",
      existingEntitlement: {
        status: "revoked",
        expires_at: new Date(Date.now() + 200 * 24 * 3600 * 1000).toISOString(),
      },
    });

    const daysFromNow = Math.round(
      (new Date(writes.entitlement.expires_at).getTime() - Date.now()) /
        (24 * 3600 * 1000),
    );
    expect(daysFromNow).toBe(31);
  });

  it("grants from now when the stored entitlement already lapsed", async () => {
    const { writes } = await runRenewalWebhook({
      plan: "monthly",
      existingEntitlement: {
        status: "active",
        expires_at: new Date(Date.now() - 5 * 24 * 3600 * 1000).toISOString(),
      },
    });

    const daysFromNow = Math.round(
      (new Date(writes.entitlement.expires_at).getTime() - Date.now()) /
        (24 * 3600 * 1000),
    );
    expect(daysFromNow).toBe(31);
  });

  it("rejects new Paystack API-credit checkout initialization", async () => {
    process.env.PAYSTACK_SECRET_KEY = "sk_test_123";
    process.env.BILLING_PUBLIC_URL = "https://app.edutu.org";
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const fetchMock = jest.spyOn(globalThis, "fetch");

    const service = new BillingService(settingsStub);
    await expect(
      service.createCheckout("user-1", "dev@example.com", {
        feature: "api_credits",
        credits: 1500,
        returnTo: "/developers",
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns an unconfigured response when Paystack is missing", async () => {
    delete process.env.PAYSTACK_SECRET_KEY;

    const service = new BillingService(settingsStub);
    const result = await service.createCheckout("user-1", "dev@example.com", {
      feature: "api_credits",
      credits: 1000,
    });

    expect(result).toMatchObject({
      provider: "paystack",
      configured: false,
    });
    expect("message" in result ? result.message : "").toContain(
      "PAYSTACK_SECRET_KEY is not configured",
    );
  });

  it("rejects webhook payloads with an invalid Paystack signature", async () => {
    process.env.PAYSTACK_SECRET_KEY = "sk_test_123";

    const service = new BillingService(settingsStub);
    await expect(
      service.handlePaystackWebhook(
        Buffer.from(
          JSON.stringify({
            event: "charge.success",
            data: {
              reference: "ref_123",
              amount: 100000,
              currency: "NGN",
              metadata: {
                user_id: "user-1",
                feature: "api_credits",
                credits: 1000,
              },
            },
          }),
        ),
        {
          event: "charge.success",
          data: {
            reference: "ref_123",
            amount: 100000,
            currency: "NGN",
            metadata: {
              user_id: "user-1",
              feature: "api_credits",
              credits: 1000,
            },
          },
        },
        "invalid-signature",
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("routes a locally verified legacy Paystack credit success through the shared fulfillment service", async () => {
    process.env.PAYSTACK_SECRET_KEY = "sk_test_123";
    const payload = {
      event: "charge.success",
      data: {
        id: 777,
        reference: "ref_legacy_100",
        amount: 10000,
        currency: "NGN",
        status: "success",
        metadata: {
          user_id: "user-1",
          feature: "api_credits",
          product_key: "api_credits_100",
          credits: 100,
          domain: "test",
        },
      },
    };
    const rawBody = Buffer.from(JSON.stringify(payload));
    const signature = createHmac("sha512", "sk_test_123")
      .update(rawBody)
      .digest("hex");
    const fulfill = jest.fn().mockResolvedValue({
      status: "fulfilled",
      creditsAdded: 100,
      ledgerId: "ledger-1",
    });
    const service = new BillingService(settingsStub, {
      fulfill,
    } as unknown as CreditPurchaseService);
    (service as any).supabase = {
      from: (table: string) => {
        if (table !== "billing_transactions")
          throw new Error("unexpected table");
        const query = {
          select: () => query,
          eq: () => query,
          maybeSingle: () =>
            Promise.resolve({
              data: {
                user_id: "user-1",
                amount: 100,
                currency: "NGN",
                status: "pending",
                type: "credit_topup",
                metadata: payload.data.metadata,
              },
              error: null,
            }),
          upsert: jest.fn().mockResolvedValue({ data: null, error: null }),
        };
        return query;
      },
    };

    await expect(
      service.handlePaystackWebhook(rawBody, payload, signature),
    ).resolves.toMatchObject({ received: true });
    expect(fulfill).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "paystack",
        environment: "sandbox",
        eventId: "777",
        providerReference: "ref_legacy_100",
        productKey: "api_credits_100",
        creditQuantity: 100,
        amountMinor: 10000,
      }),
      expect.objectContaining({ allowLegacyPaystackProduct: false }),
    );
  });

  it("does not fulfill a legacy Paystack credit when the local checkout amount differs", async () => {
    process.env.PAYSTACK_SECRET_KEY = "sk_test_123";
    const payload = {
      event: "charge.success",
      data: {
        reference: "ref_mismatch",
        amount: 10001,
        currency: "NGN",
        metadata: { user_id: "user-1", feature: "api_credits", credits: 100 },
      },
    };
    const rawBody = Buffer.from(JSON.stringify(payload));
    const signature = createHmac("sha512", "sk_test_123")
      .update(rawBody)
      .digest("hex");
    const fulfill = jest.fn();
    const service = new BillingService(settingsStub, {
      fulfill,
    } as unknown as CreditPurchaseService);
    (service as any).supabase = {
      from: () => {
        const query = {
          select: () => query,
          eq: () => query,
          maybeSingle: () =>
            Promise.resolve({
              data: {
                user_id: "user-1",
                amount: 100,
                currency: "NGN",
                status: "pending",
                metadata: payload.data.metadata,
              },
              error: null,
            }),
        };
        return query;
      },
    };

    await expect(
      service.handlePaystackWebhook(rawBody, payload, signature),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fulfill).not.toHaveBeenCalled();
  });

  it("does not fulfill a Paystack charge event whose provider status is pending", async () => {
    process.env.PAYSTACK_SECRET_KEY = "sk_test_123";
    const payload = {
      event: "charge.success",
      data: {
        reference: "ref_pending",
        amount: 10000,
        currency: "NGN",
        status: "pending",
        metadata: { user_id: "user-1", feature: "api_credits", credits: 100 },
      },
    };
    const rawBody = Buffer.from(JSON.stringify(payload));
    const signature = createHmac("sha512", "sk_test_123")
      .update(rawBody)
      .digest("hex");
    const fulfill = jest.fn();
    const service = new BillingService(settingsStub, {
      fulfill,
    } as unknown as CreditPurchaseService);

    await expect(
      service.handlePaystackWebhook(rawBody, payload, signature),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fulfill).not.toHaveBeenCalled();
  });

  it("returns canonical web grant expiry for cross-platform purchase confirmation", async () => {
    const expiresAt = "2027-08-30T10:00:00.000Z";
    jest.spyOn(db, "execute").mockResolvedValue({
      rows: [
        {
          has_canonical_data: true,
          active_grants: ["pro"],
          native_subscriptions: [],
          paid_entitlements: [{ tier: "pro", expiresAt }],
        },
      ],
    } as never);
    const service = new BillingService(settingsStub);
    (service as any).supabase = createSupabaseMock();
    const status = await service.getStatus("user-1");
    expect(status).toMatchObject({
      planTier: "pro",
      proExpiresAt: expiresAt,
      paidEntitlements: [{ tier: "pro", expiresAt }],
    });
  });

  it("reports an unavailable plan check when the entitlement query fails", async () => {
    jest
      .spyOn(db, "execute")
      .mockRejectedValue(new Error("database unavailable"));
    const service = new BillingService(settingsStub);
    (service as any).supabase = createSupabaseMock();
    await expect(service.getStatus("user-1")).rejects.toMatchObject({
      status: 503,
    });
  });

  it("keeps profile-only Pro access inactive while still returning billing history", async () => {
    jest.spyOn(db, "execute").mockResolvedValue({ rows: [] } as never);
    const service = new BillingService(settingsStub);
    (service as any).supabase = createSupabaseMock();

    const status = await service.getStatus("user-1");

    expect(status).toMatchObject({
      isPro: false,
      planTier: "none",
      proSince: PRO_SINCE_ISO,
      proExpiresAt: null,
      credits: 1200,
      subscriptionStatus: null,
      entitlements: [],
    });
    expect(status.transactions).toHaveLength(1);
    expect(status.transactions[0]).toMatchObject({
      id: "txn-1",
      provider: "paystack",
      providerReference: "ref_123",
      type: "credit_topup",
      amount: 1000,
      currency: "NGN",
      status: "completed",
      description: "Credit top-up for 1,000 credits",
      createdAt: "2026-06-22T10:00:00.000Z",
    });
  });

  it("lets canonical Scholar grants outrank legacy Pro fields and exposes a scheduled change", async () => {
    jest.spyOn(db, "execute").mockResolvedValue({
      rows: [
        {
          credits: 1200,
          has_canonical_data: true,
          active_grants: ["scholar"],
          native_subscriptions: [
            {
              status: "active",
              entitlementKey: "scholar",
              cadence: "yearly",
              providerStore: "APP_STORE",
              currentPeriodEnd: "2027-08-30T10:00:00.000Z",
              cancelAtPeriodEnd: false,
              gracePeriodExpiresAt: null,
              scheduledProductKey: "pro_monthly",
              scheduledCadence: "monthly",
              scheduledChangeAt: "2027-08-30T10:00:00.000Z",
              lastEventId: "event-scholar",
            },
          ],
        },
      ],
    } as never);
    const service = new BillingService(settingsStub);
    (service as any).supabase = createSupabaseMock();

    const status = await service.getStatus("user-1");

    expect(status).toMatchObject({
      isPro: true,
      planTier: "scholar",
      entitlements: expect.arrayContaining(["lite", "pro", "scholar"]),
      nativeSubscription: {
        state: "active",
        tier: "scholar",
        cadence: "yearly",
        store: "APP_STORE",
        renewsAt: "2027-08-30T10:00:00.000Z",
        accessUntil: "2027-08-30T10:00:00.000Z",
        cancelAtPeriodEnd: false,
        scheduledChange: {
          tier: "pro",
          cadence: "monthly",
          effectiveAt: "2027-08-30T10:00:00.000Z",
        },
        supportReference: "event-scholar",
      },
    });
  });

  it.each([
    ["grace_period", ["pro"], true],
    ["canceled", ["pro"], true],
    ["account_hold", [], false],
    ["paused", [], false],
    ["expired", [], false],
    ["refunded", [], false],
    ["price_consent_required", ["pro"], true],
  ] as const)(
    "returns canonical %s state and does not let legacy is_pro override it",
    async (state, activeGrants, expectedAccess) => {
      jest.spyOn(db, "execute").mockResolvedValue({
        rows: [
          {
            credits: 1200,
            has_canonical_data: true,
            active_grants: activeGrants,
            native_subscriptions: [
              {
                status: state,
                entitlementKey: "pro",
                cadence: "monthly",
                providerStore: "PLAY_STORE",
                currentPeriodEnd: "2026-09-30T10:00:00.000Z",
                cancelAtPeriodEnd: state === "canceled",
                gracePeriodExpiresAt:
                  state === "grace_period" ? "2026-09-05T10:00:00.000Z" : null,
                scheduledProductKey: null,
                scheduledCadence: null,
                scheduledChangeAt: null,
                lastEventId: `event-${state}`,
              },
            ],
          },
        ],
      } as never);
      const service = new BillingService(settingsStub);
      (service as any).supabase = createSupabaseMock();

      const status = await service.getStatus("user-1");

      expect(status.isPro).toBe(expectedAccess);
      expect(status.planTier).toBe(expectedAccess ? "pro" : "none");
      expect(status.subscriptionStatus).toBe(state);
      expect(status.nativeSubscription).toMatchObject({
        state,
        tier: "pro",
        cancelAtPeriodEnd: state === "canceled",
        accessUntil:
          state === "grace_period"
            ? "2026-09-05T10:00:00.000Z"
            : "2026-09-30T10:00:00.000Z",
      });
      expect(JSON.stringify(status)).not.toContain("private@example.com");
    },
  );

  it("returns zero API credits and no transactions for a new account", async () => {
    jest.spyOn(db, "execute").mockResolvedValue({ rows: [] } as any);
    const emptyResult = { data: null, error: null };
    const emptyList = { data: [], error: null };
    const createQuery = (result: any) => ({
      select: () => createQuery(result),
      in: () => createQuery(result),
      eq: () => createQuery(result),
      order: () => createQuery(result),
      limit: () => createQuery(result),
      maybeSingle: () => Promise.resolve(result),
      then: (
        resolve: (value: any) => unknown,
        reject: (reason?: unknown) => unknown,
      ) => Promise.resolve(result).then(resolve, reject),
    });
    const service = new BillingService(settingsStub);
    (service as any).supabase = {
      from: (table: string) =>
        createQuery(table === "profiles" ? emptyResult : emptyList),
    };

    const status = await service.getStatus("new-user-1");

    expect(status).toMatchObject({
      isPro: false,
      credits: 0,
      subscriptionStatus: null,
      entitlements: [],
      transactions: [],
      nativeSubscription: {
        state: "none",
        tier: "none",
      },
    });
  });
});

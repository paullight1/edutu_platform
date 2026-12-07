import { createHmac } from "node:crypto";
import { PgDialect } from "drizzle-orm/pg-core";
import { db } from "../db";
import {
  BachsWebhookService,
  decimalToMinorUnits,
} from "./bachs-webhook.service";
import type { BachsEnabledConfig } from "./providers/bachs/bachs.config";
import type { CreditPurchaseService } from "./credit-purchase.service";

const config: BachsEnabledConfig = {
  checkoutEnabled: true,
  webhookEnabled: true,
  environment: "sandbox",
  apiBaseUrl: "https://sandbox-api.bachs.io",
  apiKey: "test-key",
  webhookSecret: "webhook-secret",
  expectedOrganizationId: "org_edutu",
  productMappings: { api_credits_100: "prod_api_credits_100" },
};

function signedPayload(overrides: Record<string, unknown> = {}) {
  const timestamp = "1786449600";
  const payload = {
    id: "evt_1234567890abcdef",
    type: "collection.succeeded",
    created_at: "2026-08-11T12:00:00.000Z",
    organization_id: "org_edutu",
    data: {
      charge_id: "ch_1234567890abcdef",
      checkout_id: "chk_1234567890abcdef",
      reference: "11111111-1111-4111-8111-111111111111",
      status: "succeeded",
      amount: "4.99",
      currency: "USD",
      product_cart: [{ product_id: "prod_api_credits_100", quantity: 1 }],
      metadata: {
        edutu_intent_id: "11111111-1111-4111-8111-111111111111",
        user_id: "user_123",
      },
    },
    ...overrides,
  };
  const rawBody = Buffer.from(JSON.stringify(payload));
  const signature = createHmac("sha256", config.webhookSecret)
    .update(`${timestamp}.${rawBody.toString("utf8")}`)
    .digest("hex");
  return { payload, rawBody, timestamp, signature };
}

function signedEvent(
  type: string,
  dataOverrides: Record<string, unknown> = {},
) {
  const signed = signedPayload({
    type,
    data: {
      ...(signedPayload().payload.data as Record<string, unknown>),
      ...dataOverrides,
    },
  });
  signed.signature = createHmac("sha256", config.webhookSecret)
    .update(`${signed.timestamp}.${signed.rawBody.toString("utf8")}`)
    .digest("hex");
  return signed;
}

describe("BachsWebhookService", () => {
  afterEach(() => jest.restoreAllMocks());

  it("converts Bachs decimal money into exact minor units", () => {
    expect(decimalToMinorUnits("4.99", "USD")).toBe(499n);
    expect(decimalToMinorUnits("75000.00", "NGN")).toBe(7_500_000n);
  });

  it("stores and fulfills a valid collection exactly once", async () => {
    const tx = {
      execute: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ id: "event-row-1" }] })
        .mockResolvedValueOnce({
          rows: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              user_id: "user_123",
              product_key: "api_credits_100",
              provider_checkout_id: "chk_1234567890abcdef",
              expected_amount_minor: "499",
              currency: "USD",
              status: "open",
              product_snapshot: {
                productKey: "api_credits_100",
                providerProductId: "prod_api_credits_100",
                fulfillmentKind: "credits",
                renewalMode: "one_time",
                creditQuantity: 100,
                validityDays: null,
              },
            },
          ],
        })
        .mockResolvedValue({ rows: [] }),
    };
    const fulfillInTransaction = jest.fn().mockResolvedValue({
      status: "fulfilled",
      creditsAdded: 100,
      ledgerId: "ledger-1",
    });
    const creditPurchaseService = {
      fulfillInTransaction,
    } as unknown as CreditPurchaseService;
    jest
      .spyOn(db, "transaction")
      .mockImplementation(async (callback) => callback(tx as never));

    const service = new BachsWebhookService(config, {
      clock: () => Date.parse("2026-08-11T12:00:00.000Z"),
      creditPurchaseService,
    });
    const signed = signedPayload();
    await expect(
      service.handle(signed.rawBody, signed.timestamp, signed.signature),
    ).resolves.toMatchObject({ status: "fulfilled" });

    await expect(
      service.handle(signed.rawBody, signed.timestamp, signed.signature),
    ).resolves.toEqual({ status: "duplicate" });

    expect(tx.execute).toHaveBeenCalledTimes(4);
    expect(fulfillInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        productKey: "api_credits_100",
        creditQuantity: 100,
      }),
      expect.objectContaining({ eventRowId: "event-row-1" }),
    );
  });

  it("acknowledges a new event ID for an already recorded matching charge", async () => {
    const execute = jest
      .fn()
      .mockResolvedValueOnce({ rows: [{ id: "second-delivery" }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            status: "fulfilled",
            user_id: "user_123",
            product_key: "api_credits_100",
            expected_amount_minor: "499",
            currency: "USD",
            provider_checkout_id: "chk_1234567890abcdef",
            product_snapshot: {
              productKey: "api_credits_100",
              providerProductId: "prod_api_credits_100",
              fulfillmentKind: "credits",
              renewalMode: "one_time",
              creditQuantity: 100,
            },
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ exists: true }] })
      .mockResolvedValue({ rows: [] });
    jest
      .spyOn(db, "transaction")
      .mockImplementation(async (callback) => callback({ execute } as never));
    const signed = signedPayload({ id: "evt_anotherdelivery" });
    const service = new BachsWebhookService(config, {
      clock: () => Date.parse("2026-08-11T12:00:00Z"),
    });
    await expect(
      service.handle(signed.rawBody, signed.timestamp, signed.signature),
    ).resolves.toEqual({ status: "processed" });
    expect(execute).toHaveBeenCalledTimes(4);
  });

  it.each([
    ["checkout.completed", "processing"],
    ["checkout.expired", "expired"],
    ["collection.failed", "failed"],
  ])(
    "records %s as %s without granting access",
    async (eventType, nextStatus) => {
      const tx = {
        execute: jest
          .fn()
          .mockResolvedValueOnce({ rows: [{ id: "event-row-1" }] })
          .mockResolvedValueOnce({
            rows: [
              {
                id: "11111111-1111-4111-8111-111111111111",
                provider_checkout_id: "chk_1234567890abcdef",
                status: "open",
                expected_amount_minor: "499",
                currency: "USD",
              },
            ],
          })
          .mockResolvedValue({ rows: [] }),
      };
      jest
        .spyOn(db, "transaction")
        .mockImplementation(async (callback) => callback(tx as never));

      const signed = signedEvent(eventType);
      await expect(
        new BachsWebhookService(config, {
          clock: () => Date.parse("2026-08-11T12:00:00.000Z"),
        }).handle(signed.rawBody, signed.timestamp, signed.signature),
      ).resolves.toEqual({ status: "processed" });
      expect(tx.execute).toHaveBeenCalledTimes(4);
    },
  );

  it("quarantines underpayments and keeps their intent unfulfilled", async () => {
    const tx = {
      execute: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ id: "event-row-1" }] })
        .mockResolvedValueOnce({
          rows: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              provider_checkout_id: "chk_1234567890abcdef",
              status: "processing",
              expected_amount_minor: "499",
              currency: "USD",
            },
          ],
        })
        .mockResolvedValue({ rows: [] }),
    };
    jest
      .spyOn(db, "transaction")
      .mockImplementation(async (callback) => callback(tx as never));

    const signed = signedEvent("collection.underpaid", {
      amount: "2.00",
      amount_remaining: "2.99",
      currency: "USD",
    });
    await expect(
      new BachsWebhookService(config, {
        clock: () => Date.parse("2026-08-11T12:00:00.000Z"),
      }).handle(signed.rawBody, signed.timestamp, signed.signature),
    ).resolves.toEqual({ status: "review" });
    expect(tx.execute).toHaveBeenCalledTimes(5);
  });

  it("routes refund lifecycle events to reconciliation review", async () => {
    const tx = {
      execute: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ id: "event-row-refund" }] })
        .mockResolvedValueOnce({
          rows: [{ user_id: "user_123", amount_minor: "499", currency: "USD" }],
        })
        .mockResolvedValue({ rows: [] }),
    };
    jest
      .spyOn(db, "transaction")
      .mockImplementation(async (callback) => callback(tx as never));

    const signed = signedEvent("refund.paid", {
      refund_id: "rf_1234567890abcdef",
      refunded_amount: "4.99",
      status: "paid",
    });
    await expect(
      new BachsWebhookService(config, {
        clock: () => Date.parse("2026-08-11T12:00:00.000Z"),
      }).handle(signed.rawBody, signed.timestamp, signed.signature),
    ).resolves.toEqual({ status: "review" });

    // Event receipt, exact charge lookup, review case, then inbox transition.
    expect(tx.execute).toHaveBeenCalledTimes(4);
    const queries = tx.execute.mock.calls.map(
      ([statement]) => new PgDialect().sqlToQuery(statement).sql,
    );
    expect(queries[1]).toContain("billing_payment_ledger");
    expect(queries[2]).toContain("billing_review_cases");
    expect(queries[2]).not.toContain("billing_entitlement_grants");
  });

  it("suspends only the entitlement tied to a matched disputed charge", async () => {
    const tx = {
      execute: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ id: "event-row-dispute" }] })
        .mockResolvedValueOnce({
          rows: [{ user_id: "user_123", amount_minor: "499", currency: "USD" }],
        })
        .mockResolvedValue({ rows: [] }),
    };
    jest
      .spyOn(db, "transaction")
      .mockImplementation(async (callback) => callback(tx as never));

    const signed = signedEvent("dispute.created", {
      dispute_id: "dp_1234567890abcdef",
    });
    await expect(
      new BachsWebhookService(config, {
        clock: () => Date.parse("2026-08-11T12:00:00.000Z"),
      }).handle(signed.rawBody, signed.timestamp, signed.signature),
    ).resolves.toEqual({ status: "review" });

    // Event receipt, exact charge lookup, matching grant suspension, case, inbox.
    expect(tx.execute).toHaveBeenCalledTimes(5);
    const queries = tx.execute.mock.calls.map(
      ([statement]) => new PgDialect().sqlToQuery(statement).sql,
    );
    expect(queries[1]).toContain("billing_payment_ledger");
    expect(queries[2]).toContain("billing_entitlement_grants");
    expect(queries[2]).toContain("source_resource_id");
    expect(queries[3]).toContain("billing_review_cases");
  });

  it("does not suspend access when a disputed charge cannot be matched", async () => {
    const tx = {
      execute: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ id: "event-row-orphan-dispute" }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValue({ rows: [] }),
    };
    jest
      .spyOn(db, "transaction")
      .mockImplementation(async (callback) => callback(tx as never));

    const signed = signedEvent("dispute.created", {
      charge_id: "ch_unmatched_123",
      dispute_id: "dp_orphan_123",
    });
    await expect(
      new BachsWebhookService(config, {
        clock: () => Date.parse("2026-08-11T12:00:00.000Z"),
      }).handle(signed.rawBody, signed.timestamp, signed.signature),
    ).resolves.toEqual({ status: "review" });

    const queries = tx.execute.mock.calls.map(
      ([statement]) => new PgDialect().sqlToQuery(statement).sql,
    );
    expect(queries).toHaveLength(4);
    expect(queries.join(" ")).not.toContain("billing_entitlement_grants");
    expect(queries[2]).toContain("billing_review_cases");
  });

  it("does not downgrade a fulfilled intent when a late failure arrives", async () => {
    const tx = {
      execute: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ id: "event-row-1" }] })
        .mockResolvedValueOnce({
          rows: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              provider_checkout_id: "chk_1234567890abcdef",
              status: "fulfilled",
              expected_amount_minor: "499",
              currency: "USD",
            },
          ],
        })
        .mockResolvedValue({ rows: [] }),
    };
    jest
      .spyOn(db, "transaction")
      .mockImplementation(async (callback) => callback(tx as never));

    const signed = signedEvent("collection.failed");
    await expect(
      new BachsWebhookService(config, {
        clock: () => Date.parse("2026-08-11T12:00:00.000Z"),
      }).handle(signed.rawBody, signed.timestamp, signed.signature),
    ).resolves.toEqual({ status: "processed" });
    // Inbox insert, locked intent read, event completion; no intent downgrade.
    expect(tx.execute).toHaveBeenCalledTimes(3);
  });

  it("fulfills a Lite/Pro one-time pass into the entitlement grant function", async () => {
    const subscriptionConfig = {
      ...config,
      productMappings: {
        ...config.productMappings,
        pro_monthly_pass: "prod_pro_monthly",
      },
    };
    const signed = signedPayload({
      data: {
        ...(signedPayload().payload.data as Record<string, unknown>),
        amount: "15.00",
        product_cart: [{ product_id: "prod_pro_monthly", quantity: 1 }],
      },
    });
    const data = signed.payload.data as Record<string, unknown>;
    data.metadata = {
      edutu_intent_id: "11111111-1111-4111-8111-111111111111",
      user_id: "user_123",
    };
    signed.rawBody = Buffer.from(JSON.stringify(signed.payload));
    signed.signature = createHmac("sha256", subscriptionConfig.webhookSecret)
      .update(`${signed.timestamp}.${signed.rawBody.toString("utf8")}`)
      .digest("hex");

    const tx = {
      execute: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ id: "event-row-1" }] })
        .mockResolvedValueOnce({
          rows: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              user_id: "user_123",
              product_key: "pro_monthly_pass",
              provider_checkout_id: "chk_1234567890abcdef",
              expected_amount_minor: "1500",
              currency: "USD",
              status: "open",
              product_snapshot: {
                productKey: "pro_monthly_pass",
                providerProductId: "prod_pro_monthly",
                fulfillmentKind: "pro",
                renewalMode: "one_time",
                creditQuantity: 0,
                validityDays: 31,
              },
            },
          ],
        })
        .mockResolvedValue({ rows: [] }),
    };
    jest
      .spyOn(db, "transaction")
      .mockImplementation(async (callback) => callback(tx as never));

    await expect(
      new BachsWebhookService(subscriptionConfig, {
        clock: () => Date.parse("2026-08-11T12:00:00.000Z"),
      }).handle(signed.rawBody, signed.timestamp, signed.signature),
    ).resolves.toEqual({ status: "fulfilled" });
    expect(tx.execute).toHaveBeenCalledTimes(5);
  });

  it("quarantines a signed success whose event identity disagrees with the checkout owner", async () => {
    const signed = signedPayload();
    signed.payload.data = {
      ...(signed.payload.data as Record<string, unknown>),
      metadata: {
        edutu_intent_id: "11111111-1111-4111-8111-111111111111",
        user_id: "another-user",
      },
    };
    signed.rawBody = Buffer.from(JSON.stringify(signed.payload));
    signed.signature = createHmac("sha256", config.webhookSecret)
      .update(`${signed.timestamp}.${signed.rawBody.toString("utf8")}`)
      .digest("hex");
    const tx = {
      execute: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ id: "event-row-1" }] })
        .mockResolvedValue({ rows: [] }),
    };
    jest
      .spyOn(db, "transaction")
      .mockImplementation(async (callback) => callback(tx as never));
    const fulfillInTransaction = jest.fn();
    const creditPurchaseService = {
      fulfillInTransaction,
    } as unknown as CreditPurchaseService;

    await expect(
      new BachsWebhookService(config, {
        clock: () => Date.parse("2026-08-11T12:00:00.000Z"),
        creditPurchaseService,
      }).handle(signed.rawBody, signed.timestamp, signed.signature),
    ).resolves.toEqual({ status: "review" });
    expect(fulfillInTransaction).not.toHaveBeenCalled();
  });

  it("does not grant access for an untrusted organization", async () => {
    const signed = signedPayload({ organization_id: "org_other" });
    const transaction = jest.spyOn(db, "transaction");
    const service = new BachsWebhookService(config, {
      clock: () => Date.parse("2026-08-11T12:00:00.000Z"),
    });

    await expect(
      service.handle(signed.rawBody, signed.timestamp, signed.signature),
    ).rejects.toMatchObject({ status: 400 });
    expect(transaction).not.toHaveBeenCalled();
  });
});

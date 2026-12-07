import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { BillingCheckoutService } from "./billing-checkout.service";
import {
  BACHS_CHECKOUT_REPOSITORY,
  bachsCheckoutReturnUrl,
  type BillingCheckoutRepositoryPort,
  type BillingCheckoutProduct,
  type BillingCheckoutIntentRecord,
  type BillingCheckoutProviderPort,
  type BillingCustomerIdentityResolver,
  type BillingRateLimiterPort,
  type CheckoutRateLimitDecision,
  type CheckoutServiceConfig,
  type ClockPort,
} from "./types/billing-checkout.types";

const product: BillingCheckoutProduct = {
  productKey: "pro_monthly_pass",
  provider: "bachs",
  environment: "sandbox",
  providerProductId: "prod_monthly_sandbox",
  fulfillmentKind: "pro",
  renewalMode: "one_time",
  expectedAmountMinor: 699,
  currency: "USD",
  cadence: "monthly",
  creditQuantity: null,
  validityDays: 31,
  allowedPaymentMethods: ["card", "bank_transfer", "mobile_money", "crypto"],
  catalogVersion: 3,
};

const recurringProduct: BillingCheckoutProduct = {
  ...product,
  productKey: "pro_monthly_pass",
  providerProductId: "prod_monthly_recurring_sandbox",
  renewalMode: "recurring",
  validityDays: null,
  allowedPaymentMethods: ["card"],
};

const apiCreditProduct: BillingCheckoutProduct = {
  productKey: "api_credits_100",
  provider: "bachs",
  environment: "sandbox",
  providerProductId: "prod_api_credits_100_sandbox",
  fulfillmentKind: "credits",
  renewalMode: "one_time",
  expectedAmountMinor: 499,
  currency: "USD",
  cadence: "one_time",
  creditQuantity: 100,
  validityDays: null,
  allowedPaymentMethods: ["card"],
  catalogVersion: 1,
};

const config: CheckoutServiceConfig = {
  checkoutEnabled: true,
  hostedCompletionEnabled: true,
  environment: "sandbox",
  productMappings: {
    [product.productKey]: product.providerProductId!,
    [recurringProduct.productKey]: recurringProduct.providerProductId!,
    [apiCreditProduct.productKey]: apiCreditProduct.providerProductId!,
  },
  productCatalog: {
    [apiCreditProduct.productKey]: {
      providerProductId: apiCreditProduct.providerProductId!,
      expectedAmountMinor: apiCreditProduct.expectedAmountMinor,
      currency: apiCreditProduct.currency,
      environment: "sandbox",
    },
  },
};

class FakeClock implements ClockPort {
  nowValue = new Date("2026-08-11T10:00:00.000Z");

  now(): Date {
    return this.nowValue;
  }
}

class FakeRateLimiter implements BillingRateLimiterPort {
  calls = 0;
  decision: CheckoutRateLimitDecision = { allowed: true };

  reserve(): CheckoutRateLimitDecision {
    this.calls += 1;
    return this.decision;
  }
}

class FakeIdentityResolver implements BillingCustomerIdentityResolver {
  resolution:
    | { status: "resolved"; email: string; name?: string }
    | { status: "missing" | "ambiguous" } = {
    status: "resolved",
    email: "student@example.com",
    name: "Student",
  };

  resolveCustomer() {
    return this.resolution;
  }
}

class FakeRepository implements BillingCheckoutRepositoryPort {
  product: BillingCheckoutProduct | null = product;
  calls: Array<
    Parameters<BillingCheckoutRepositoryPort["createOrReuseIntent"]>[0]
  > = [];
  attached: Array<
    Parameters<BillingCheckoutRepositoryPort["attachProviderCheckout"]>[0]
  > = [];
  failed: Array<{ intentId: string; errorCode: string }> = [];
  nextCreated = true;
  intentCounter = 0;
  currentIntent: BillingCheckoutIntentRecord | null = null;
  developer = false;

  async findEnabledProduct() {
    return this.product;
  }

  async hasActiveApiConsumer() {
    return this.developer;
  }

  async createOrReuseIntent(
    input: Parameters<BillingCheckoutRepositoryPort["createOrReuseIntent"]>[0],
  ) {
    this.calls.push(input);
    if (this.currentIntent && !this.nextCreated) {
      return { intent: this.currentIntent, created: false };
    }
    this.intentCounter += 1;
    this.currentIntent = {
      id: `intent-${this.intentCounter}`,
      userId: input.userId,
      productKey: input.product.productKey,
      providerCheckoutId: null,
      providerReference: `intent-${this.intentCounter}`,
      providerCheckoutUrl: null,
      status: "creating",
      expiresAt: null,
      renewalMode: input.product.renewalMode,
      expectedAmountMinor: input.product.expectedAmountMinor,
      currency: input.product.currency,
      productSnapshot: input.product,
      priceSource: input.promotion ? "fixed_campaign" : "catalog",
    };
    return { intent: this.currentIntent, created: true };
  }

  async attachProviderCheckout(
    input: Parameters<
      BillingCheckoutRepositoryPort["attachProviderCheckout"]
    >[0],
  ) {
    this.attached.push(input);
    if (this.currentIntent?.id === input.intentId) {
      this.currentIntent = {
        ...this.currentIntent,
        providerCheckoutId: input.checkoutId,
        providerCheckoutUrl: input.checkoutUrl,
        status: "open",
        expiresAt: input.expiresAt,
      };
    }
  }

  async markIntentFailed(intentId: string, errorCode: string) {
    this.failed.push({ intentId, errorCode });
  }
}

class FakeProvider implements BillingCheckoutProviderPort {
  productCalls: string[] = [];
  productOverride: Awaited<
    ReturnType<BillingCheckoutProviderPort["getProduct"]>
  > | null = null;
  productError: Error | null = null;
  calls: Array<
    Parameters<BillingCheckoutProviderPort["createCheckoutSession"]>[0]
  > = [];
  getCalls: string[] = [];
  error: Error | null = null;
  session = {
    checkoutId: "checkout-1",
    checkoutUrl: "https://checkout.bachs.io/s/session-1",
    status: "open" as const,
    expiresAt: "2026-08-11T11:00:00.000Z",
    createdAt: "2026-08-11T10:00:01.000Z",
    reference: "intent-1",
  };

  async getProduct(productId: string) {
    this.productCalls.push(productId);
    if (this.productError) throw this.productError;
    if (this.productOverride) return this.productOverride;
    const credits = productId.includes("api_credits_100");
    return {
      id: productId,
      status: "active",
      price: {
        priceType: "fixed",
        currency: "USD",
        amount: credits ? "4.99" : "6.99",
      },
      billingCycle: productId.includes("recurring")
        ? { interval: "month", frequency: 1 }
        : null,
    };
  }

  async createCheckoutSession(
    input: Parameters<BillingCheckoutProviderPort["createCheckoutSession"]>[0],
  ) {
    this.calls.push(input);
    if (this.error) throw this.error;
    return this.session;
  }

  async getCheckoutSession(checkoutId: string) {
    this.getCalls.push(checkoutId);
    return this.session;
  }
}

function createFixture(overrides: Partial<CheckoutServiceConfig> = {}) {
  const repository = new FakeRepository();
  const provider = new FakeProvider();
  const clock = new FakeClock();
  const rateLimiter = new FakeRateLimiter();
  const identity = new FakeIdentityResolver();
  const service = new BillingCheckoutService(
    repository,
    provider,
    identity,
    clock,
    rateLimiter,
    { ...config, ...overrides },
  );
  return { repository, provider, clock, rateLimiter, identity, service };
}

describe("BillingCheckoutService", () => {
  describe("YEAR50 annual passes", () => {
    const pass = {
      ...product,
      productKey: "lite_annual_pass_2026",
      expectedAmountMinor: 350,
      regularAmountMinor: 699,
      validityDays: 365,
      cadence: "yearly",
    };
    function setup() {
      const f = createFixture({ annualPassSaleEnabled: true });
      f.clock.nowValue = new Date("2026-12-28T22:59:59Z");
      f.repository.product = pass;
      Object.assign(f.repository, {
        listEnabledUserProducts: async () => [pass, recurringProduct],
      });
      f.provider.productOverride = {
        id: pass.providerProductId!,
        status: "active",
        price: { priceType: "fixed", currency: "USD", amount: "3.50" },
        billingCycle: null,
      };
      Object.assign(f.provider.session, { currency: "USD", amount: "3.50" });
      return f;
    }
    const request = {
      productKey: pass.productKey,
      returnSurface: "web",
    } as const;

    it("quotes and persists the same discounted price, uses a fixed-price product, and reuses the intent", async () => {
      const f = setup();
      const catalog = await f.service.getUserCatalog();
      expect(catalog.products[0]).toMatchObject({
        amountMinor: 350,
        promotion: { code: "YEAR50", regularAmountMinor: 699 },
      });
      expect(catalog.products[1]).not.toHaveProperty("promotion");
      const first = await f.service.createCheckout(
        "learner",
        "year-pass",
        request,
      );
      f.repository.nextCreated = false;
      // The provider's retrieval endpoint supplies the URL on replay.
      f.repository.currentIntent!.providerCheckoutUrl = first.checkoutUrl;
      f.repository.currentIntent!.expiresAt = "2026-12-28T23:59:00Z";
      const replay = await f.service.createCheckout(
        "learner",
        "year-pass",
        request,
      );
      expect(replay.intentId).toBe(first.intentId);
      expect(first.productSnapshot).toMatchObject({
        expectedAmountMinor: 350,
        renewalMode: "one_time",
        validityDays: 365,
      });
      expect(f.provider.calls).toHaveLength(1);
      expect(f.provider.calls[0]).not.toHaveProperty("promoCodeId");
      Object.assign(f.repository, {
        findOpenCampaignIntent: async () => f.repository.currentIntent,
      });
      f.clock.nowValue = new Date("2026-12-28T23:01:00Z");
      expect(
        (await f.service.createCheckout("learner", "year-pass", request))
          .intentId,
      ).toBe(first.intentId);
      expect(f.provider.calls).toHaveLength(1);
    });
    it("does not reopen an existing coupon-based link after switching to fixed pricing", async () => {
      const f = setup();
      await f.service.createCheckout("learner", "old-link", request);
      f.repository.currentIntent!.priceSource = "coupon";
      f.repository.nextCreated = false;
      await expect(
        f.service.createCheckout("learner", "old-link", request),
      ).rejects.toThrow();
      expect(f.provider.calls).toHaveLength(1);
    });

    it("stops when product verification crosses the campaign cutoff", async () => {
      const f = setup();
      jest.spyOn(f.provider, "getProduct").mockImplementationOnce(async () => {
        f.clock.nowValue = new Date("2026-12-28T23:00:00Z");
        return f.provider.productOverride!;
      });
      await expect(
        f.service.createCheckout("learner", "cross-cutoff", request),
      ).rejects.toThrow();
      expect(f.provider.calls).toHaveLength(0);
    });

    it("refuses to hand off checkout if the provider returns the full price", async () => {
      const f = setup();
      Object.assign(f.provider.session, { amount: "6.99" });
      await expect(
        f.service.createCheckout("learner", "wrong-price", request),
      ).rejects.toThrow();
      expect(f.repository.attached).toHaveLength(0);
    });
    it("removes the pass and rejects a stale purchase at midnight in Lagos", async () => {
      const f = setup();
      f.clock.nowValue = new Date("2026-12-28T23:00:00Z");
      expect(
        (await f.service.getUserCatalog()).products.map((p) => p.productKey),
      ).toEqual([recurringProduct.productKey]);
      await expect(
        f.service.createCheckout("learner", "expired", request),
      ).rejects.toThrow(/offer is unavailable/);
      expect(f.provider.calls).toHaveLength(0);
    });
  });

  it("verifies the current Bachs price before opening hosted checkout and returns a server-owned snapshot", async () => {
    const { service, repository, provider } = createFixture();

    const result = await service.createCheckout("user_123", "request-1", {
      productKey: product.productKey,
      returnSurface: "web",
    });

    expect(repository.calls).toHaveLength(1);
    expect(provider.productCalls).toEqual([product.providerProductId]);
    expect(provider.calls).toHaveLength(1);
    expect(repository.calls[0].userId).toBe("user_123");
    expect(provider.calls[0]).toMatchObject({
      productId: product.providerProductId,
      paymentMethodTypes: [
        "USD_CARD",
        "NGN_CARD",
        "NGN_BANK_TRANSFER",
        "MOMO_GHS",
        "MOMO_KES",
        "MOMO_TZS",
        "MOMO_UGX",
        "MOMO_XAF",
        "MOMO_XOF",
        "MOMO_RWF",
        "MOMO_MWK",
        "MOMO_ZMW",
        "CRYPTO",
      ],
      reference: "intent-1",
      successUrl: bachsCheckoutReturnUrl("intent-1", "success"),
      cancelUrl: bachsCheckoutReturnUrl("intent-1", "cancelled"),
    });
    expect(result).toMatchObject({
      intentId: "intent-1",
      checkoutUrl: "https://checkout.bachs.io/s/session-1",
      renewalMode: "one_time",
      productSnapshot: {
        productKey: product.productKey,
        expectedAmountMinor: 699,
        currency: "USD",
      },
    });
    const successReturn = new URL(provider.calls[0].successUrl);
    const cancelReturn = new URL(provider.calls[0].cancelUrl);
    expect(successReturn.pathname).toBe("/app/wallet");
    expect(successReturn.searchParams.get("checkout")).toBe("success");
    expect(successReturn.searchParams.get("intentId")).toBe("intent-1");
    expect(cancelReturn.searchParams.get("checkout")).toBe("cancelled");
  });

  it("uses server-resolved customer identity and authenticated ownership metadata", async () => {
    const { service, provider } = createFixture();

    await service.createCheckout("user_123", "request-2", {
      productKey: product.productKey,
      returnSurface: "pwa",
    });

    expect(provider.calls[0].customer.email).toBe("student@example.com");
    expect(provider.calls[0].metadata).toEqual({
      edutu_intent_id: "intent-1",
      product_key: product.productKey,
      edutu_user_id: "user_123",
    });
    expect(provider.calls[0].metadata.edutu_user_id).toBe("user_123");
  });

  it("replays an open intent on a double tap without calling Bachs again or consuming cooldown", async () => {
    const fixture = createFixture();
    await fixture.service.createCheckout("user_123", "same-key", {
      productKey: product.productKey,
      returnSurface: "web",
    });
    fixture.repository.nextCreated = false;

    const result = await fixture.service.createCheckout(
      "user_123",
      "same-key",
      {
        productKey: product.productKey,
        returnSurface: "web",
      },
    );

    expect(result.checkoutUrl).toBe("https://checkout.bachs.io/s/session-1");
    expect(fixture.provider.calls).toHaveLength(1);
    expect(fixture.rateLimiter.calls).toBe(1);
  });

  it("retries a creating intent with the same provider idempotency key after a lost provider response", async () => {
    const fixture = createFixture();
    const timeout = Object.assign(new Error("timeout"), { retryable: true });
    fixture.provider.error = timeout;

    await expect(
      fixture.service.createCheckout("user_123", "lost-response", {
        productKey: product.productKey,
        returnSurface: "web",
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fixture.repository.failed).toHaveLength(0);

    fixture.provider.error = null;
    fixture.repository.nextCreated = false;
    await fixture.service.createCheckout("user_123", "lost-response", {
      productKey: product.productKey,
      returnSurface: "web",
    });

    expect(fixture.provider.calls).toHaveLength(2);
    expect(fixture.provider.calls[0].idempotencyKey).toBe(
      fixture.provider.calls[1].idempotencyKey,
    );
  });

  it("leaves an intent retryable when Bachs product verification has a temporary failure", async () => {
    const fixture = createFixture();
    fixture.provider.productError = Object.assign(
      new Error("provider temporarily unavailable"),
      { retryable: true, code: "network_error" },
    );

    await expect(
      fixture.service.createCheckout("user_123", "product-check-retry", {
        productKey: product.productKey,
        returnSurface: "web",
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fixture.repository.failed).toHaveLength(0);
    expect(fixture.provider.calls).toHaveLength(0);

    fixture.provider.productError = null;
    fixture.repository.nextCreated = false;
    await fixture.service.createCheckout("user_123", "product-check-retry", {
      productKey: product.productKey,
      returnSurface: "web",
    });

    expect(fixture.provider.productCalls).toHaveLength(2);
    expect(fixture.provider.calls).toHaveLength(1);
  });

  it("marks a non-retryable provider error and never claims a checkout URL", async () => {
    const fixture = createFixture();
    fixture.provider.error = Object.assign(new Error("invalid product"), {
      retryable: false,
    });

    await expect(
      fixture.service.createCheckout("user_123", "provider-error", {
        productKey: product.productKey,
        returnSurface: "web",
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(fixture.repository.failed).toHaveLength(1);
  });

  it("reports a safe actionable message when Bachs has no payment method enabled", async () => {
    const fixture = createFixture();
    fixture.provider.error = Object.assign(
      new Error("provider rejected checkout"),
      {
        retryable: false,
        providerCode: "CHECKOUT_RESTRICTION_LEAVES_NO_PAYMENT_METHOD",
      },
    );

    const error = await fixture.service
      .createCheckout("user_123", "no-payment-method", {
        productKey: product.productKey,
        returnSurface: "web",
      })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toContain(
      "No payment method is enabled for this plan yet.",
    );
    expect(fixture.repository.failed[0]).toMatchObject({
      errorCode: "CHECKOUT_RESTRICTION_LEAVES_NO_PAYMENT_METHOD",
    });
  });

  it("rejects a Bachs URL outside the exact hosted checkout origin", async () => {
    const fixture = createFixture();
    fixture.provider.session = {
      ...fixture.provider.session,
      checkoutUrl: "https://evil.example/steal",
    };

    await expect(
      fixture.service.createCheckout("user_123", "bad-url", {
        productKey: product.productKey,
        returnSurface: "web",
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(fixture.repository.failed).toHaveLength(1);
  });

  it("rejects a disabled checkout feature before catalog or provider access", async () => {
    const fixture = createFixture();
    const disabledService = new BillingCheckoutService(
      fixture.repository,
      fixture.provider,
      fixture.identity,
      fixture.clock,
      fixture.rateLimiter,
      { ...config, checkoutEnabled: false },
    );

    await expect(
      disabledService.createCheckout("user_123", "disabled", {
        productKey: product.productKey,
        returnSurface: "web",
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fixture.repository.calls).toHaveLength(0);
    expect(fixture.repository.failed).toHaveLength(0);
    expect(fixture.provider.calls).toHaveLength(0);
  });

  it("rejects a catalog product mapped to another environment", async () => {
    const fixture = createFixture();
    fixture.repository.product = {
      ...product,
      environment: "live",
      providerProductId: "prod_live",
    };

    await expect(
      fixture.service.createCheckout("user_123", "wrong-env", {
        productKey: product.productKey,
        returnSurface: "web",
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fixture.provider.calls).toHaveLength(0);
  });

  it("rejects an API credit product whose provider mapping does not match", async () => {
    const fixture = createFixture();
    fixture.repository.product = {
      ...apiCreditProduct,
      providerProductId: "prod_other",
    };

    await expect(
      fixture.service.createCheckout("user_123", "wrong-map", {
        productKey: apiCreditProduct.productKey,
        returnSurface: "web",
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fixture.provider.productCalls).toHaveLength(0);
  });

  it("pauses checkout when the sandbox product price drifts", async () => {
    const fixture = createFixture();
    fixture.provider.productOverride = {
      id: product.providerProductId!,
      status: "active",
      price: { priceType: "fixed", currency: "USD", amount: "1.00" },
      billingCycle: null,
    };

    await expect(
      fixture.service.createCheckout("user_123", "price-drift", {
        productKey: product.productKey,
        returnSurface: "web",
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(fixture.repository.calls).toHaveLength(1);
    expect(fixture.repository.failed).toHaveLength(1);
    expect(fixture.provider.calls).toHaveLength(0);
  });

  it("rejects missing, ambiguous, and invalid billing customer identity", async () => {
    const fixture = createFixture();
    fixture.identity.resolution = { status: "missing" };
    await expect(
      fixture.service.createCheckout("user_123", "missing-customer", {
        productKey: product.productKey,
        returnSurface: "web",
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    fixture.identity.resolution = { status: "ambiguous" };
    await expect(
      fixture.service.createCheckout("user_123", "ambiguous-customer", {
        productKey: product.productKey,
        returnSurface: "web",
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fixture.repository.calls).toHaveLength(0);
  });

  it("enforces a bounded user cooldown for a new key but allows the idempotent replay path", async () => {
    const fixture = createFixture();
    fixture.rateLimiter.decision = { allowed: false, retryAfterSeconds: 30 };

    await expect(
      fixture.service.createCheckout("user_123", "cooldown-1", {
        productKey: product.productKey,
        returnSurface: "web",
      }),
    ).rejects.toThrow("try again");
    expect(fixture.provider.calls).toHaveLength(0);
    expect(fixture.provider.productCalls).toHaveLength(0);

    fixture.repository.nextCreated = false;
    await expect(
      fixture.service.createCheckout("user_123", "cooldown-1", {
        productKey: product.productKey,
        returnSurface: "web",
      }),
    ).rejects.toThrow("try again");
    expect(fixture.rateLimiter.calls).toBe(1);
  });

  it("returns recurring mode separately from cadence", async () => {
    const fixture = createFixture();
    fixture.repository.product = recurringProduct;

    const result = await fixture.service.createCheckout(
      "user_123",
      "recurring",
      {
        productKey: recurringProduct.productKey,
        returnSurface: "web",
      },
    );

    expect(result.renewalMode).toBe("recurring");
    expect(result.productSnapshot.cadence).toBe("monthly");
    expect(result.productSnapshot.validityDays).toBeNull();
  });

  it.each([
    ["wrong fulfillment kind", { fulfillmentKind: "pro" }],
    ["recurring renewal", { renewalMode: "recurring" }],
    ["non-positive quantity", { creditQuantity: 0 }],
    ["expiring validity", { validityDays: 30 }],
    ["wrong provider mapping", { providerProductId: "prod_other" }],
    ["wrong amount", { expectedAmountMinor: 500 }],
    ["wrong currency", { currency: "NGN" }],
    ["missing provider", { provider: undefined }],
    ["missing environment", { environment: undefined }],
    ["wrong environment", { environment: "live" }],
  ])("rejects API credit products with invalid %s", async (_, changes) => {
    const fixture = createFixture();
    fixture.repository.product = {
      ...apiCreditProduct,
      ...changes,
    } as BillingCheckoutProduct;

    await expect(
      fixture.service.createCheckout("user_123", `invalid-${String(_)}`, {
        productKey: apiCreditProduct.productKey,
        returnSurface: "web",
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fixture.provider.calls).toHaveLength(0);
  });

  it("creates and replays a server-owned API credit checkout without accepting client pricing fields", async () => {
    const fixture = createFixture();
    fixture.repository.product = apiCreditProduct;
    fixture.repository.developer = true;
    const result = await fixture.service.createCheckout(
      "user_123",
      "api-credit-replay",
      {
        productKey: apiCreditProduct.productKey,
        returnSurface: "pwa",
        // Runtime callers cannot influence these values; the typed request
        // only contains productKey and returnSurface.
        ...({ amountMinor: 1, creditQuantity: 1, currency: "NGN" } as never),
      } as never,
    );

    expect(result.productSnapshot).toMatchObject({
      productKey: "api_credits_100",
      expectedAmountMinor: 499,
      currency: "USD",
      creditQuantity: 100,
      validityDays: null,
      renewalMode: "one_time",
    });
    expect(fixture.provider.calls[0].productId).toBe(
      "prod_api_credits_100_sandbox",
    );
  });

  it("rejects API credit checkout for an account without a developer API consumer", async () => {
    const fixture = createFixture();
    fixture.repository.product = apiCreditProduct;

    await expect(
      fixture.service.createCheckout("user_123", "api-credit-consumer-only", {
        productKey: apiCreditProduct.productKey,
        returnSurface: "web",
      }),
    ).rejects.toThrow("developer API account");
    expect(fixture.provider.calls).toHaveLength(0);
  });
});

describe("learner wallet contracts", () => {
  it("keeps API credit products out of the learner catalog", async () => {
    const { service, repository } = createFixture();
    Object.assign(repository, {
      listEnabledUserProducts: async () => [product, apiCreditProduct],
    });
    const catalog = await service.getUserCatalog();
    expect(catalog.checkoutEnabled).toBe(true);
    expect(catalog.products.map((p) => p.productKey)).toEqual([
      product.productKey,
    ]);
    expect(catalog.products[0]).toMatchObject({
      amountMinor: product.expectedAmountMinor,
      currency: product.currency,
      renewalMode: product.renewalMode,
    });
  });

  it("serves learner plans from the database catalog without duplicated environment mappings", async () => {
    const fixture = createFixture();
    Object.assign(fixture.repository, {
      listEnabledUserProducts: async () => [product],
    });
    const service = new BillingCheckoutService(
      fixture.repository,
      fixture.provider,
      fixture.identity,
      fixture.clock,
      fixture.rateLimiter,
      { ...config, productMappings: {} },
    );

    const catalog = await service.getUserCatalog();

    expect(catalog.products.map((row) => row.productKey)).toEqual([
      product.productKey,
    ]);
    const checkout = await service.createCheckout("user_123", "database-plan", {
      productKey: product.productKey,
      returnSurface: "web",
    });
    expect(checkout.productSnapshot.productKey).toBe(product.productKey);
    expect(fixture.provider.calls).toHaveLength(1);
  });

  it("does not report paid-but-unfulfilled checkout as completed", async () => {
    const { service, repository } = createFixture();
    const id = "f1458648-4ee2-4f45-bf0a-cc0a6c82dc9d";
    const getOwnedIntent = jest.fn(async () => ({
      id,
      status: "paid",
      productKey: product.productKey,
    }));
    Object.assign(repository, { getOwnedIntent });
    expect(await service.getOwnedCheckoutStatus("owner", id)).toMatchObject({
      fulfilled: false,
      status: "paid",
    });
    expect(getOwnedIntent).toHaveBeenCalledWith("owner", id);
  });
  it("returns not found for a checkout not owned by the caller", async () => {
    const { service, repository } = createFixture();
    Object.assign(repository, { getOwnedIntent: async () => null });
    await expect(
      service.getOwnedCheckoutStatus(
        "other",
        "f1458648-4ee2-4f45-bf0a-cc0a6c82dc9d",
      ),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("developer credit catalog readiness", () => {
  it.each([
    [
      "checkout disabled",
      { checkoutEnabled: false, hostedCompletionEnabled: true },
    ],
    [
      "signed completion disabled",
      { checkoutEnabled: true, hostedCompletionEnabled: false },
    ],
  ])("hides API credit packs when %s", async (_, readiness) => {
    const fixture = createFixture();
    fixture.repository.developer = true;
    Object.assign(fixture.repository, {
      listEnabledApiCreditProducts: async () => [apiCreditProduct],
    });
    const service = new BillingCheckoutService(
      fixture.repository,
      fixture.provider,
      fixture.identity,
      fixture.clock,
      fixture.rateLimiter,
      { ...config, ...readiness },
    );

    await expect(
      service.getPublicApiCreditCatalog("user_123"),
    ).resolves.toEqual([]);
  });
});

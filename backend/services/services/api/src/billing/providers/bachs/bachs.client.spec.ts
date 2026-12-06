import { BachsClient, BachsProviderError } from "./bachs.client";
import { BachsConfigError, loadBachsConfig } from "./bachs.config";

const validEnvironment = {
  BACHS_CHECKOUT_ENABLED: "true",
  BACHS_ENVIRONMENT: "sandbox",
  BACHS_API_BASE_URL: "https://sandbox-api.bachs.io",
  BACHS_API_KEY: "test-api-key",
  BACHS_WEBHOOK_SECRET: "test-webhook-secret",
  BACHS_EXPECTED_ORGANIZATION_ID: "org_test",
  BACHS_PRODUCT_MAPPINGS: "{}",
};

const validApiCreditEnvironment = {
  ...validEnvironment,
  BACHS_PRODUCT_MAPPINGS: JSON.stringify({
    api_credits_100: "prod_api_credits_100_sandbox",
    api_credits_250: "prod_api_credits_250_sandbox",
    api_credits_700: "prod_api_credits_700_sandbox",
  }),
  BACHS_PRODUCT_CATALOG: JSON.stringify({
    api_credits_100: {
      providerProductId: "prod_api_credits_100_sandbox",
      expectedAmountMinor: 499,
      currency: "USD",
      environment: "sandbox",
    },
    api_credits_250: {
      providerProductId: "prod_api_credits_250_sandbox",
      expectedAmountMinor: 999,
      currency: "USD",
      environment: "sandbox",
    },
    api_credits_700: {
      providerProductId: "prod_api_credits_700_sandbox",
      expectedAmountMinor: 1999,
      currency: "USD",
      environment: "sandbox",
    },
  }),
};

const checkoutResponse = {
  checkout_id: "chk_123",
  checkout_url: "https://checkout.bachs.io/c/tok_123",
  status: "open",
  expires_at: "2026-08-12T12:00:00.000Z",
  created_at: "2026-08-11T12:00:00.000Z",
  reference: "intent_123",
};

describe("BachsClient", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  function createClient() {
    return new BachsClient(loadBachsConfig(validEnvironment));
  }

  it("requires a complete server-owned catalog for API credit mappings", () => {
    expect(() =>
      loadBachsConfig({
        ...validApiCreditEnvironment,
        BACHS_PRODUCT_CATALOG: JSON.stringify({
          api_credits_100: {
            providerProductId: "prod_api_credits_100_sandbox",
            expectedAmountMinor: 499,
            currency: "USD",
            environment: "sandbox",
          },
        }),
      }),
    ).toThrow(BachsConfigError);

    expect(() =>
      loadBachsConfig({
        ...validApiCreditEnvironment,
        BACHS_PRODUCT_CATALOG: JSON.stringify({
          api_credits_100: {
            providerProductId: "prod_api_credits_100_sandbox",
            expectedAmountMinor: 0,
            currency: "USD",
            environment: "sandbox",
          },
          api_credits_250: {
            providerProductId: "prod_api_credits_250_sandbox",
            expectedAmountMinor: 999,
            currency: "usd",
            environment: "sandbox",
          },
          api_credits_700: {
            providerProductId: "prod_api_credits_700_sandbox",
            expectedAmountMinor: 1999,
            currency: "USD",
            environment: "live",
          },
        }),
      }),
    ).toThrow(BachsConfigError);
  });

  it("accepts API credit catalog entries only when mapping, price, currency, and environment agree", () => {
    const config = loadBachsConfig(validApiCreditEnvironment);

    expect(config).toMatchObject({
      environment: "sandbox",
      productMappings: {
        api_credits_100: "prod_api_credits_100_sandbox",
      },
      productCatalog: {
        api_credits_100: {
          providerProductId: "prod_api_credits_100_sandbox",
          expectedAmountMinor: 499,
          currency: "USD",
          environment: "sandbox",
        },
      },
    });
  });

  it("keeps Bachs disabled by default and rejects incomplete enabled configuration", () => {
    expect(loadBachsConfig({}).checkoutEnabled).toBe(false);

    expect(() =>
      loadBachsConfig({
        BACHS_CHECKOUT_ENABLED: "true",
        BACHS_ENVIRONMENT: "sandbox",
      }),
    ).toThrow(BachsConfigError);
  });

  it("keeps signed settlement and reconciliation reads available when checkout is rolled back", async () => {
    const config = loadBachsConfig({
      ...validApiCreditEnvironment,
      BACHS_CHECKOUT_ENABLED: "false",
      BACHS_WEBHOOK_ENABLED: "true",
    });
    expect(config).toMatchObject({
      checkoutEnabled: false,
      webhookEnabled: true,
      apiBaseUrl: "https://sandbox-api.bachs.io",
      apiKey: "test-api-key",
      productMappings: expect.objectContaining({
        api_credits_100: "prod_api_credits_100_sandbox",
      }),
    });

    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          items: [],
          pagination: {
            next_cursor: null,
            prev_cursor: null,
            has_more: false,
            limit: 100,
            offset: 0,
          },
        }),
        { status: 200 },
      ),
    );
    await expect(new BachsClient(config).listPayments()).resolves.toMatchObject(
      {
        items: [],
      },
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "https://sandbox-api.bachs.io/v1/payments",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("allows the application to boot with Bachs disabled and makes no provider request", async () => {
    const fetchMock = jest.spyOn(global, "fetch");
    const client = new BachsClient(loadBachsConfig({}));

    await expect(client.getPayment("chrg_123")).rejects.toMatchObject({
      code: "bachs_disabled",
      operation: "get_payment",
      retryable: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("retrieves sandbox product status and fixed one-time price metadata", async () => {
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: "prod_monthly",
          organization_id: "org_test",
          status: "active",
          price: { price_type: "fixed", currency: "USD", amount: "15.00" },
          billing_cycle: null,
        }),
        { status: 200 },
      ),
    );

    await expect(createClient().getProduct("prod_monthly")).resolves.toEqual({
      id: "prod_monthly",
      status: "active",
      price: { priceType: "fixed", currency: "USD", amount: "15.00" },
      billingCycle: null,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://sandbox-api.bachs.io/v1/products/prod_monthly",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("rejects a product returned from another Bachs organization", async () => {
    jest.spyOn(global, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: "prod_monthly",
          organization_id: "org_someone_else",
          status: "active",
          price: { price_type: "fixed", currency: "USD", amount: "15.00" },
          billing_cycle: null,
        }),
        { status: 200 },
      ),
    );

    await expect(
      createClient().getProduct("prod_monthly"),
    ).rejects.toMatchObject({
      code: "invalid_provider_response",
      operation: "get_product",
      retryable: false,
    });
  });

  it("creates a catalog checkout with an idempotency key and no client money amount", async () => {
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(checkoutResponse), { status: 201 }),
      );

    const checkout = await createClient().createCheckoutSession({
      productId: "prod_monthly",
      customer: { email: "buyer@example.test", name: "Buyer Example" },
      billingCurrency: "USD",
      paymentMethodTypes: [
        "USD_CARD",
        "NGN_BANK_TRANSFER",
        "MOMO_KES",
        "CRYPTO",
      ],
      successUrl: "https://pay.edutu.org/result",
      cancelUrl: "https://pay.edutu.org/result?state=cancelled",
      reference: "intent_123",
      metadata: { intent_id: "intent_123" },
      idempotencyKey: "checkout_intent_123",
    });

    expect(checkout.checkoutId).toBe("chk_123");
    expect(checkout.checkoutUrl).toBe("https://checkout.bachs.io/c/tok_123");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://sandbox-api.bachs.io/v1/checkout-sessions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer test-api-key",
          "Idempotency-Key": "checkout_intent_123",
        }),
      }),
    );
    const request = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(String(request.body))).toEqual({
      customer: { email: "buyer@example.test", name: "Buyer Example" },
      product_cart: [{ product_id: "prod_monthly", quantity: 1 }],
      billing_currency: "USD",
      payment_method_types: [
        "USD_CARD",
        "NGN_BANK_TRANSFER",
        "MOMO_KES",
        "CRYPTO",
      ],
      success_url: "https://pay.edutu.org/result",
      cancel_url: "https://pay.edutu.org/result?state=cancelled",
      reference: "intent_123",
      metadata: { intent_id: "intent_123" },
    });
  });

  it("pre-applies the Bachs coupon and reads the provider-confirmed amount", async () => {
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ...checkoutResponse,
          amount: "50.00",
          currency: "USD",
          discount: { promo_code_id: "promo_year50" },
        }),
        { status: 201 },
      ),
    );
    const session = await createClient().createCheckoutSession({
      productId: "prod_annual_lite",
      promoCodeId: "promo_year50",
      customer: { email: "buyer@example.test" },
      successUrl: "https://pay.edutu.org/result",
      cancelUrl: "https://pay.edutu.org/result?state=cancelled",
      idempotencyKey: "checkout_annual",
    });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
      product_cart: [{ product_id: "prod_annual_lite", quantity: 1 }],
      promo_code_id: "promo_year50",
    });
    expect(session).toMatchObject({
      amount: "50.00",
      currency: "USD",
      promoCodeId: "promo_year50",
    });
  });

  it("rejects a malformed checkout response before returning an untrusted URL", async () => {
    jest.spyOn(global, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ...checkoutResponse,
          checkout_url: "https://evil.test",
        }),
        { status: 201 },
      ),
    );

    await expect(
      createClient().createCheckoutSession({
        productId: "prod_monthly",
        customer: { email: "buyer@example.test" },
        successUrl: "https://pay.edutu.org/result",
        cancelUrl: "https://pay.edutu.org/result?state=cancelled",
        idempotencyKey: "checkout_intent_124",
      }),
    ).rejects.toMatchObject({
      code: "invalid_provider_response",
      operation: "create_checkout_session",
    });
  });

  it("retries a retryable POST exactly once with the same idempotency key", async () => {
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify(checkoutResponse), { status: 201 }),
      );

    await createClient().createCheckoutSession({
      productId: "prod_monthly",
      customer: { email: "buyer@example.test" },
      successUrl: "https://pay.edutu.org/result",
      cancelUrl: "https://pay.edutu.org/result?state=cancelled",
      idempotencyKey: "checkout_intent_125",
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [, init] of fetchMock.mock.calls) {
      expect((init as RequestInit).headers).toEqual(
        expect.objectContaining({ "Idempotency-Key": "checkout_intent_125" }),
      );
    }
  });

  it("does not retry HTTP 408 because only network failures, 429, and 5xx are retryable", async () => {
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 408 }));

    await expect(
      createClient().createCheckoutSession({
        productId: "prod_monthly",
        customer: { email: "buyer@example.test" },
        successUrl: "https://pay.edutu.org/result",
        cancelUrl: "https://pay.edutu.org/result?state=cancelled",
        idempotencyKey: "checkout_intent_408",
      }),
    ).rejects.toMatchObject({
      code: "provider_http_error",
      status: 408,
      retryable: false,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry a non-retryable provider response or expose its body", async () => {
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error_code: "CHECKOUT_RESTRICTION_LEAVES_NO_PAYMENT_METHOD",
          detail: "buyer@example.test test-api-key",
        }),
        { status: 400 },
      ),
    );

    const error = await createClient()
      .createCustomer({
        email: "buyer@example.test",
        idempotencyKey: "customer_123",
      })
      .catch((caught: unknown) => caught);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(error).toBeInstanceOf(BachsProviderError);
    expect(error).toMatchObject({
      code: "provider_http_error",
      status: 400,
      retryable: false,
      operation: "create_customer",
      providerCode: "CHECKOUT_RESTRICTION_LEAVES_NO_PAYMENT_METHOD",
    });
    expect(String(error)).not.toContain("buyer@example.test");
    expect(String(error)).not.toContain("test-api-key");
  });

  it("ignores provider error values that are not safe machine-readable codes", async () => {
    jest.spyOn(global, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error_code: "buyer@example.test" }), {
        status: 400,
      }),
    );

    const error = await createClient()
      .createCustomer({
        email: "buyer@example.test",
        idempotencyKey: "customer_invalid_error_code",
      })
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ code: "provider_http_error", status: 400 });
    expect(error).toHaveProperty("providerCode", undefined);
    expect(String(error)).not.toContain("buyer@example.test");
  });

  it("creates portal sessions only when Bachs returns a portal origin URL", async () => {
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: "psn_123",
          url: "https://portal.bachs.io/s/token_123",
        }),
        { status: 201 },
      ),
    );

    await expect(
      createClient().createPortalSession({
        customerId: "cust_123",
        idempotencyKey: "portal_123",
      }),
    ).resolves.toEqual({
      id: "psn_123",
      url: "https://portal.bachs.io/s/token_123",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://sandbox-api.bachs.io/v1/customers/cust_123/portal-sessions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "Idempotency-Key": "portal_123" }),
      }),
    );
  });

  it("offers validated retrieval and pagination primitives for reconciliation", async () => {
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(checkoutResponse), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            items: [
              {
                id: "chrg_123",
                reference: "intent_123",
                status: "succeeded",
                is_refundable: true,
                amount: "10.00",
                amount_paid: "10.00",
                amount_remaining: "0.00",
                settlement_amount: "9.00",
                currency: "USD",
                created_at: "2026-08-11T12:00:00.000Z",
                updated_at: "2026-08-11T12:00:00.000Z",
              },
            ],
            pagination: {
              next_cursor: null,
              prev_cursor: null,
              has_more: false,
              limit: 20,
              offset: 0,
            },
          }),
          { status: 200 },
        ),
      );

    const client = createClient();
    await expect(client.getCheckoutSession("chk_123")).resolves.toMatchObject({
      checkoutId: "chk_123",
    });
    await expect(client.listPayments({ limit: 20 })).resolves.toMatchObject({
      items: [
        expect.objectContaining({
          amount: "10.00",
          settlementAmount: "9.00",
        }),
      ],
    });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://sandbox-api.bachs.io/v1/checkout-sessions/chk_123",
      "https://sandbox-api.bachs.io/v1/payments?limit=20",
    ]);
  });

  it("accepts the documented list-payment shape and preserves a missing paid amount", async () => {
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          items: [
            {
              id: "pay_123",
              reference: "checkout_ref",
              status: "pending",
              amount: "10.00",
              amount_paid: null,
              amount_remaining: null,
              settlement_amount: null,
              currency: "USD",
              is_refundable: null,
              transaction_date: "2026-10-16T12:00:00.000Z",
              completed_at: null,
              meta: { user_id: "user_123" },
            },
          ],
          pagination: {
            next_cursor: null,
            prev_cursor: null,
            has_more: true,
            limit: 100,
            offset: 200,
          },
        }),
        { status: 200 },
      ),
    );

    await expect(
      new BachsClient(loadBachsConfig(validApiCreditEnvironment)).listPayments({
        offset: 200,
        limit: 100,
      }),
    ).resolves.toMatchObject({
      items: [
        expect.objectContaining({
          id: "pay_123",
          amountPaid: null,
          createdAt: "2026-10-16T12:00:00.000Z",
          metadata: { user_id: "user_123" },
        }),
      ],
      pagination: { hasMore: true, offset: 200 },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://sandbox-api.bachs.io/v1/payments?offset=200&limit=100",
      expect.objectContaining({ method: "GET" }),
    );
  });
});

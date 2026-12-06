import { Injectable } from "@nestjs/common";
import { randomBytes, createHash } from "crypto";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { toDatabaseUserId } from "../common/user-id";
import {
  assertApiCreditProductContract,
  assertBillingCheckoutProductContract,
  type BillingCheckoutProduct,
} from "./types/billing-checkout.types";

export type BillingEnvironment = "sandbox" | "live";
export type BillingRenewalMode = "recurring" | "one_time";
export type BillingFulfillmentKind = "pro" | "season_pass" | "credits";

export type BillingProduct = BillingCheckoutProduct;

export type CheckoutIntent = {
  id: string;
  userId: string;
  productKey: string;
  providerCheckoutId: string | null;
  providerReference: string | null;
  status: string;
  expiresAt: string | null;
  renewalMode: BillingRenewalMode;
  expectedAmountMinor: number;
  currency: string;
  accessUntil?: string | null;
  priceSource?: string;
  environment?: BillingEnvironment;
};

export type PublicCheckoutStatus =
  | "processing"
  | "active"
  | "failed"
  | "cancelled"
  | "underpaid"
  | "needs_review";

type RowResult<T> = { rows?: T[] };

@Injectable()
export class BillingRepository {
  private assertEnvironment(
    environment: string,
  ): asserts environment is BillingEnvironment {
    if (environment !== "sandbox" && environment !== "live") {
      throw new Error("Unsupported billing environment");
    }
  }

  private mapFulfillmentKind(value: unknown): BillingFulfillmentKind {
    switch (String(value)) {
      case "one_time_pass":
      case "subscription":
        return "pro";
      case "season_pass":
        return "season_pass";
      case "credit_pack":
        return "credits";
      default:
        throw new Error("Unsupported billing product fulfillment kind");
    }
  }

  private assertReturnSurface(returnSurface: string): void {
    if (returnSurface !== "web" && returnSurface !== "pwa") {
      throw new Error("Unsupported checkout return surface");
    }
  }

  static minorUnitsToDecimal(amountMinor: number, currency: string): string {
    if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) {
      throw new Error("amountMinor must be a non-negative safe integer");
    }

    const normalized = currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(normalized)) {
      throw new Error("currency must be an ISO 4217 code");
    }

    const supportedCurrencies = new Set(Intl.supportedValuesOf("currency"));
    if (!supportedCurrencies.has(normalized)) {
      throw new Error(`Unsupported ISO 4217 currency: ${normalized}`);
    }

    const fractionDigits = new Intl.NumberFormat("en", {
      style: "currency",
      currency: normalized,
    }).resolvedOptions().maximumFractionDigits;
    if (typeof fractionDigits !== "number") {
      throw new Error(`Currency precision is unavailable: ${normalized}`);
    }
    const divisor = 10n ** BigInt(fractionDigits);
    const minor = BigInt(amountMinor);
    const whole = minor / divisor;
    if (fractionDigits === 0) return whole.toString();
    const fraction = (minor % divisor).toString().padStart(fractionDigits, "0");
    return `${whole}.${fraction}`;
  }

  static toPublicStatus(status: string): PublicCheckoutStatus {
    switch (status.toLowerCase()) {
      case "fulfilled":
        return "active";
      case "cancelled":
      case "canceled":
      case "expired":
        return "cancelled";
      case "underpaid":
        return "underpaid";
      case "review_required":
      case "quarantined":
      case "dead_letter":
        return "needs_review";
      case "failed":
      case "provider_failed":
        return "failed";
      default:
        return "processing";
    }
  }

  async findEnabledProduct(
    productKey: string,
    environment: BillingEnvironment,
  ): Promise<BillingProduct | null> {
    this.assertEnvironment(environment);
    const result = await db.execute(sql`
      ${this.productQuery(environment)}
      where product.product_key = ${productKey} and product.enabled = true
      limit 1
    `);
    const row = (result as RowResult<Record<string, unknown>>).rows?.[0];
    return row ? this.mapProduct(row, environment) : null;
  }

  private productQuery(environment: BillingEnvironment, userId?: string) {
    const coverage = userId
      ? sql`case when regular.product_key is not null then
      public.billing_pass_coverage_end(${userId}, ${environment}, product.feature_key, now()) end`
      : sql`null`;
    return sql`select product.product_key, product.fulfillment_kind, product.renewal_mode,
             mapping.provider_product_id, product.expected_amount_minor,
             product.currency, product.cadence, product.credit_quantity,
             extract(epoch from product.entitlement_duration) / 86400 as validity_days,
             coalesce(
               product.payment_method_policy->'allowed_methods',
               '[]'::jsonb
             ) as allowed_payment_methods,
             product.catalog_version,
             regular.expected_amount_minor as regular_amount_minor, ${coverage} as coverage_ends_at
      from billing_products product
      inner join billing_product_provider_mappings mapping
        on mapping.product_key = product.product_key
       and mapping.provider = 'bachs' and mapping.environment = ${environment}
      left join billing_products regular
        on product.product_key = product.feature_key || '_annual_pass_2026'
       and regular.product_key = product.feature_key || '_yearly_pass'
       and regular.currency = product.currency`;
  }

  private mapProduct(
    row: Record<string, unknown>,
    environment: BillingEnvironment,
  ): BillingProduct {
    const product: BillingProduct = {
      productKey: String(row.product_key),
      provider: "bachs",
      environment,
      fulfillmentKind: this.mapFulfillmentKind(row.fulfillment_kind),
      renewalMode: String(row.renewal_mode) as BillingRenewalMode,
      providerProductId: row.provider_product_id
        ? String(row.provider_product_id)
        : null,
      expectedAmountMinor: Number(row.expected_amount_minor),
      currency: String(row.currency).toUpperCase(),
      cadence: row.cadence ? String(row.cadence) : null,
      creditQuantity:
        row.credit_quantity == null ? null : Number(row.credit_quantity),
      validityDays:
        row.validity_days == null ? null : Number(row.validity_days),
      allowedPaymentMethods: Array.isArray(row.allowed_payment_methods)
        ? (row.allowed_payment_methods as BillingProduct["allowedPaymentMethods"])
        : ["card"],
      catalogVersion: Number(row.catalog_version),
      ...(row.regular_amount_minor != null && {
        regularAmountMinor: Number(row.regular_amount_minor),
        coverageEndsAt: row.coverage_ends_at
          ? new Date(row.coverage_ends_at as string | Date).toISOString()
          : null,
      }),
    };
    assertBillingCheckoutProductContract(product);
    assertApiCreditProductContract(product);
    return product;
  }

  async listEnabledUserProducts(
    environment: BillingEnvironment,
    userId?: string,
  ): Promise<BillingProduct[]> {
    this.assertEnvironment(environment);
    const result = await db.execute(sql`
      ${this.productQuery(environment, userId)}
      where product.enabled = true
        and product.product_key not in ('api_credits_100', 'api_credits_250', 'api_credits_700')
      order by product.expected_amount_minor asc limit 100
    `);
    return ((result as RowResult<Record<string, unknown>>).rows ?? []).flatMap(
      (row) => {
        try {
          return [this.mapProduct(row, environment)];
        } catch {
          // One invalid catalog row must not hide other available plans.
          return [];
        }
      },
    );
  }

  async hasActiveApiConsumer(userId: string): Promise<boolean> {
    const databaseUserId = toDatabaseUserId(userId);
    const result = await db.execute(sql`
      select 1
      from api_consumers
      where owner_user_id = ${databaseUserId}::uuid
        and status = 'active'
      limit 1
    `);
    return ((result as RowResult<unknown>).rows ?? []).length > 0;
  }

  async listEnabledApiCreditProducts(
    environment: BillingEnvironment,
  ): Promise<BillingProduct[]> {
    this.assertEnvironment(environment);
    const result = await db.execute(sql`
      select product.product_key, product.fulfillment_kind, product.renewal_mode,
             mapping.provider_product_id, product.expected_amount_minor,
             product.currency, product.cadence, product.credit_quantity,
             extract(epoch from product.entitlement_duration) / 86400 as validity_days,
             coalesce(product.payment_method_policy->'allowed_methods', '[]'::jsonb)
               as allowed_payment_methods,
             product.catalog_version
      from billing_products product
      inner join billing_product_provider_mappings mapping
        on mapping.product_key = product.product_key
       and mapping.provider = 'bachs'
       and mapping.environment = ${environment}
      where product.enabled = true
        and product.product_key in ('api_credits_100', 'api_credits_250', 'api_credits_700')
      order by product.credit_quantity asc
    `);
    return ((result as RowResult<Record<string, unknown>>).rows ?? [])
      .map((row) => ({
        productKey: String(row.product_key),
        provider: "bachs" as const,
        environment,
        fulfillmentKind: "credits" as const,
        renewalMode: String(row.renewal_mode) as BillingRenewalMode,
        providerProductId: row.provider_product_id
          ? String(row.provider_product_id)
          : null,
        expectedAmountMinor: Number(row.expected_amount_minor),
        currency: String(row.currency).toUpperCase(),
        cadence: row.cadence ? String(row.cadence) : null,
        creditQuantity: Number(row.credit_quantity),
        validityDays:
          row.validity_days == null ? null : Number(row.validity_days),
        allowedPaymentMethods: Array.isArray(row.allowed_payment_methods)
          ? (row.allowed_payment_methods as BillingProduct["allowedPaymentMethods"])
          : (["card"] as BillingProduct["allowedPaymentMethods"]),
        catalogVersion: Number(row.catalog_version),
      }))
      .filter((product) => {
        try {
          assertBillingCheckoutProductContract(product);
          assertApiCreditProductContract(product);
          return true;
        } catch {
          return false;
        }
      });
  }

  async createOrReuseIntent(input: {
    userId: string;
    environment: BillingEnvironment;
    product: BillingProduct;
    promotion?: { code: string; regularAmountMinor: number };
    idempotencyKey: string;
    returnSurface: string;
  }): Promise<{ intent: CheckoutIntent; created: boolean }> {
    this.assertEnvironment(input.environment);
    this.assertReturnSurface(input.returnSurface);
    const payable = input.product.expectedAmountMinor;
    const publicTokenHash = createHash("sha256")
      .update(randomBytes(32))
      .digest("hex");

    const result = await db.execute(sql`
      insert into billing_checkout_intents (
        public_token_hash, user_id, provider, environment, product_key,
        product_snapshot, expected_amount_minor, currency, status,
        idempotency_key, return_surface, expires_at
      )
      select
        ${publicTokenHash}, ${input.userId}, 'bachs', ${input.environment},
        product.product_key,
        jsonb_build_object(
          'productKey', product.product_key,
          'fulfillmentKind', case when product.fulfillment_kind = 'credit_pack' then 'credits'
                                  when product.fulfillment_kind in ('one_time_pass', 'subscription') then 'pro'
                                  else product.fulfillment_kind end,
          'renewalMode', product.renewal_mode,
          'providerProductId', mapping.provider_product_id,
          'amountMinor', ${payable}::bigint,
          'expectedAmountMinor', ${payable}::bigint,
          'regularAmountMinor', ${input.promotion?.regularAmountMinor ?? payable}::bigint,
          'priceSource', ${input.promotion ? "fixed_campaign" : "catalog"}::text,
          'campaign', ${input.promotion?.code ?? null}::text,
          'currency', product.currency,
          'cadence', product.cadence,
          'creditQuantity', product.credit_quantity,
          'validityDays', extract(epoch from product.entitlement_duration) / 86400,
          'paymentMethods', coalesce(
            product.payment_method_policy->'allowed_methods',
            '[]'::jsonb
          ),
          'catalogVersion', product.catalog_version
        ),
        ${payable}::bigint, product.currency,
        'creating', ${input.idempotencyKey}, ${input.returnSurface},
        now() + interval '60 minutes'
      from billing_products product
      inner join billing_product_provider_mappings mapping
        on mapping.product_key = product.product_key
       and mapping.provider = 'bachs'
       and mapping.environment = ${input.environment}
      where product.product_key = ${input.product.productKey}
        and product.enabled = true
        and mapping.provider_product_id = ${input.product.providerProductId}
        and product.expected_amount_minor = ${input.product.expectedAmountMinor}
        and product.currency = upper(${input.product.currency})::char(3)
        and product.renewal_mode = ${input.product.renewalMode}
        and product.credit_quantity is not distinct from ${input.product.creditQuantity}
        and extract(epoch from product.entitlement_duration) / 86400 is not distinct from ${input.product.validityDays}
        and product.catalog_version = ${input.product.catalogVersion}
      on conflict (provider, environment, user_id, idempotency_key)
        do nothing
      returning id, user_id, product_key, provider_checkout_id,
                provider_reference, status, expires_at,
                product_snapshot->>'renewalMode' as renewal_mode, product_snapshot->>'priceSource' as price_source,
                expected_amount_minor, currency
    `);
    const inserted = (result as RowResult<Record<string, unknown>>).rows?.[0];
    if (inserted) return { intent: this.mapIntent(inserted), created: true };

    const existing = await db.execute(sql`
      select id, user_id, product_key, provider_checkout_id,
             provider_reference, status, expires_at,
             product_snapshot->>'renewalMode' as renewal_mode, product_snapshot->>'priceSource' as price_source,
             expected_amount_minor, currency
      from billing_checkout_intents
      where provider = 'bachs'
        and environment = ${input.environment}
        and user_id = ${input.userId}
        and idempotency_key = ${input.idempotencyKey}
      limit 1
    `);
    const row = (existing as RowResult<Record<string, unknown>>).rows?.[0];
    if (!row) throw new Error("Unable to create or retrieve checkout intent");
    if (String(row.product_key) !== input.product.productKey) {
      throw new Error("Idempotency key was already used for another product");
    }
    return { intent: this.mapIntent(row), created: false };
  }

  async attachProviderCheckout(input: {
    intentId: string;
    checkoutId: string;
    checkoutUrl: string;
    expiresAt: string;
  }): Promise<void> {
    await db.execute(sql`
      update billing_checkout_intents
      set provider_checkout_id = ${input.checkoutId},
          provider_reference = ${input.intentId},
          provider_checkout_url_hash = encode(
            digest(${input.checkoutUrl}, 'sha256'), 'hex'
          ),
          status = 'open', expires_at = ${input.expiresAt}::timestamptz,
          updated_at = now()
      where id = ${input.intentId}::uuid and status in ('creating', 'open')
    `);
  }

  async markIntentFailed(intentId: string, errorCode: string): Promise<void> {
    await db.execute(sql`
      update billing_checkout_intents
      set status = 'provider_failed', failure_code = ${errorCode},
          updated_at = now()
      where id = ${intentId}::uuid and status = 'creating'
    `);
  }

  async findOpenCampaignIntent(
    userId: string,
    environment: BillingEnvironment,
    productKey: string,
    idempotencyKey: string,
  ) {
    const result = await db.execute(sql`
      select id, user_id, product_key, provider_checkout_id, provider_reference, status, expires_at,
             expected_amount_minor, currency, product_snapshot->>'renewalMode' as renewal_mode, product_snapshot->>'priceSource' as price_source
      from billing_checkout_intents
      where provider = 'bachs' and environment = ${environment} and user_id = ${userId}
        and product_key = ${productKey} and idempotency_key = ${idempotencyKey}
        and product_snapshot->>'priceSource' = 'fixed_campaign' and status = 'open'
    `);
    const row = (result as RowResult<Record<string, unknown>>).rows?.[0];
    return row ? this.mapIntent(row) : null;
  }

  async getOwnedIntent(
    userId: string,
    intentId: string,
  ): Promise<CheckoutIntent | null> {
    const result = await db.execute(sql`
      select id, user_id, environment, product_key, provider_checkout_id,
             provider_reference, status, expires_at,
             product_snapshot->>'renewalMode' as renewal_mode, product_snapshot->>'priceSource' as price_source,
             expected_amount_minor, currency,
             coalesce((select max(grant_row.valid_until)
                from billing_payment_ledger ledger
                join billing_entitlement_grants grant_row
                  on grant_row.provider = ledger.provider
                 and grant_row.environment = ledger.environment
                 and grant_row.source_resource_id = ledger.provider_resource_id
                 and grant_row.user_id = ledger.user_id
               where ledger.checkout_intent_id = billing_checkout_intents.id
                 and ledger.user_id = ${userId}
                 and grant_row.status = 'active' and grant_row.revoked_at is null
                 and (grant_row.valid_until is null or grant_row.valid_until > now())
                 and billing_checkout_intents.status = 'fulfilled'),
             (select max(grant_row.valid_until)
              from billing_provider_subscriptions subscription
              join billing_entitlement_grants grant_row
                on grant_row.provider = subscription.provider
               and grant_row.environment = subscription.environment
               and grant_row.source_kind = 'subscription'
               and grant_row.source_resource_id = subscription.provider_subscription_id
               and grant_row.user_id = subscription.user_id
              where subscription.checkout_intent_id = billing_checkout_intents.id
                and subscription.user_id = ${userId}
                and grant_row.status = 'active' and grant_row.revoked_at is null
                 and grant_row.valid_from <= now()
                 and (grant_row.valid_until is null or grant_row.valid_until > now())
                and billing_checkout_intents.status = 'fulfilled')) as access_until
      from billing_checkout_intents
      where id = ${intentId}::uuid and user_id = ${userId}
      limit 1
    `);
    const row = (result as RowResult<Record<string, unknown>>).rows?.[0];
    return row ? this.mapIntent(row) : null;
  }

  async findProviderCustomerId(
    userId: string,
    environment: BillingEnvironment,
  ): Promise<string | null> {
    this.assertEnvironment(environment);
    const result = await db.execute(sql`
      select provider_customer_id
      from billing_provider_customers
      where provider = 'bachs' and environment = ${environment}
        and user_id = ${userId}
      limit 1
    `);
    const row = (result as RowResult<Record<string, unknown>>).rows?.[0];
    return row?.provider_customer_id ? String(row.provider_customer_id) : null;
  }

  private mapIntent(row: Record<string, unknown>): CheckoutIntent {
    return {
      id: String(row.id),
      userId: String(row.user_id),
      ...(row.environment
        ? { environment: String(row.environment) as BillingEnvironment }
        : {}),
      productKey: String(row.product_key),
      providerCheckoutId: row.provider_checkout_id
        ? String(row.provider_checkout_id)
        : null,
      providerReference: row.provider_reference
        ? String(row.provider_reference)
        : null,
      status: String(row.status),
      expiresAt: row.expires_at
        ? new Date(row.expires_at as string | Date).toISOString()
        : null,
      renewalMode: String(row.renewal_mode) as BillingRenewalMode,
      expectedAmountMinor: Number(row.expected_amount_minor),
      currency: String(row.currency),
      ...(typeof row.price_source === "string"
        ? { priceSource: row.price_source }
        : {}),
      ...(row.access_until !== undefined
        ? {
            accessUntil: row.access_until
              ? new Date(row.access_until as string | Date).toISOString()
              : null,
          }
        : {}),
    };
  }
}

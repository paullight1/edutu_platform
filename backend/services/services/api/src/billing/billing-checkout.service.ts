import {
  BadRequestException,
  NotFoundException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createHash } from "crypto";
import { sql } from "drizzle-orm";
import { annualPassPromotion, isCampaignPass } from "./annual-pass-promotion";
import { isSubscriptionProductKey } from "./plan-tiers";
import { CacheService } from "../common/cache/cache.service";
import { db } from "../db";
import { decimalToMinorUnits } from "./providers/bachs/bachs-money";
import { matchesBachsCadence } from "./providers/bachs/bachs-cadence";
import { toBachsPaymentMethodTypes } from "./providers/bachs/bachs.types";
import {
  bachsCheckoutReturnUrl,
  BACHS_CHECKOUT_CONFIG,
  BACHS_CHECKOUT_ORIGIN,
  BACHS_CHECKOUT_PROVIDER,
  BACHS_CHECKOUT_REPOSITORY,
  BILLING_CLOCK,
  BILLING_CUSTOMER_IDENTITY_RESOLVER,
  BILLING_RATE_LIMITER,
  type BillingCheckoutIntentRecord,
  type BillingCheckoutProduct,
  type BillingCheckoutProviderPort,
  type BillingCheckoutRepositoryPort,
  type BillingCheckoutResult,
  type BillingCustomerIdentityResolution,
  type BillingCustomerIdentityResolver,
  type BillingProductSnapshot,
  type BillingRateLimiterPort,
  type CheckoutRateLimitDecision,
  type CheckoutServiceConfig,
  type ClockPort,
  type CreateCheckoutRequest,
  assertApiCreditProductContract,
  isApiCreditProductKey,
} from "./types/billing-checkout.types";

const COOLDOWN_SECONDS = 3;

type VerifiedCustomer = Extract<
  BillingCustomerIdentityResolution,
  { status: "resolved" }
>;

type ProviderFailure = {
  code?: unknown;
  retryable?: unknown;
  providerCode?: unknown;
};

class ProductVerificationUnavailableException extends ServiceUnavailableException {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
  }
}

/**
 * Resolves a billing email from the canonical, server-owned auth subject. The
 * controller normally supplies the identity populated by the verified auth
 * guard; this provider is a safe fallback for internal callers.
 */
@Injectable()
export class ProfileBillingCustomerIdentityResolver implements BillingCustomerIdentityResolver {
  async resolveCustomer(
    rawAuthSubject: string,
  ): Promise<BillingCustomerIdentityResolution> {
    const result = await db.execute(sql`
      select email, full_name
      from profiles
      where user_id::text = ${rawAuthSubject}
      limit 2
    `);
    const rows =
      (
        result as {
          rows?: Array<{ email?: unknown; full_name?: unknown }>;
        }
      ).rows ?? [];

    if (rows.length !== 1 || typeof rows[0].email !== "string") {
      return { status: rows.length > 1 ? "ambiguous" : "missing" };
    }

    const email = rows[0].email.trim();
    if (!email) return { status: "missing" };
    const name =
      typeof rows[0].full_name === "string" && rows[0].full_name.trim()
        ? rows[0].full_name.trim()
        : undefined;
    return { status: "resolved", email, ...(name ? { name } : {}) };
  }
}

/** Uses the shared cache when Redis is configured and falls back locally. */
@Injectable()
export class CachedBillingCheckoutRateLimiter implements BillingRateLimiterPort {
  constructor(private readonly cache: CacheService) {}

  async reserve(
    rawAuthSubject: string,
    input: { idempotencyKey: string; now: Date },
  ): Promise<CheckoutRateLimitDecision> {
    const subjectHash = createHash("sha256")
      .update(rawAuthSubject)
      .digest("hex");
    const cacheKey = `billing:checkout:cooldown:${subjectHash}`;
    const previous = await this.cache.get<{ reservedAt: number }>(cacheKey);
    const elapsed = previous
      ? input.now.getTime() - previous.reservedAt
      : Infinity;

    if (elapsed < COOLDOWN_SECONDS * 1_000) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((COOLDOWN_SECONDS * 1_000 - elapsed) / 1_000),
        ),
      };
    }

    await this.cache.set(
      cacheKey,
      { reservedAt: input.now.getTime() },
      COOLDOWN_SECONDS,
    );
    return { allowed: true };
  }
}

@Injectable()
export class BillingCheckoutService {
  private readonly blockedIntentIds = new Map<string, number>();

  constructor(
    @Inject(BACHS_CHECKOUT_REPOSITORY)
    private readonly repository: BillingCheckoutRepositoryPort,
    @Inject(BACHS_CHECKOUT_PROVIDER)
    private readonly provider: BillingCheckoutProviderPort,
    @Inject(BILLING_CUSTOMER_IDENTITY_RESOLVER)
    private readonly identityResolver: BillingCustomerIdentityResolver,
    @Inject(BILLING_CLOCK) private readonly clock: ClockPort,
    @Inject(BILLING_RATE_LIMITER)
    private readonly rateLimiter: BillingRateLimiterPort,
    @Inject(BACHS_CHECKOUT_CONFIG)
    private readonly config: CheckoutServiceConfig,
  ) {}

  assertCheckoutReady(): void {
    if (!this.config.checkoutEnabled || !this.config.hostedCompletionEnabled) {
      throw new ServiceUnavailableException(
        "Bachs checkout is temporarily unavailable.",
      );
    }
  }

  async getUserCatalog(userId?: string) {
    const products =
      (await this.repository.listEnabledUserProducts?.(
        this.config.environment,
        userId,
      )) ?? [];
    return {
      // The controller additionally probes persistent protocol storage before
      // advertising checkout. Provider configuration alone cannot release it.
      checkoutEnabled: Boolean(
        this.config.checkoutEnabled && this.config.hostedCompletionEnabled,
      ),
      checkoutUnavailableReason: this.config.hostedCompletionEnabled
        ? null
        : "Bachs checkout and signed payment confirmation are not ready yet",
      products: products
        .filter(
          (product) =>
            !isApiCreditProductKey(product.productKey) &&
            this.isHostedFulfillableProduct(product),
        )
        .flatMap((product) => {
          const promotion = annualPassPromotion(
            product,
            this.config.annualPassSaleEnabled,
            this.clock.now(),
          );
          if (isCampaignPass(product.productKey) && !promotion) return [];
          return [
            {
              productKey: product.productKey,
              amountMinor:
                promotion?.amountMinor ?? product.expectedAmountMinor,
              ...(promotion && {
                promotion,
                coverageEndsAt: product.coverageEndsAt ?? null,
              }),
              currency: product.currency,
              creditQuantity: product.creditQuantity,
              renewalMode: product.renewalMode,
              cadence: product.cadence,
              validityDays: product.validityDays,
              fulfillmentKind: product.fulfillmentKind,
            },
          ];
        }),
    };
  }

  async getOwnedCheckoutStatus(userId: string, intentId: string) {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        intentId,
      )
    )
      throw new BadRequestException("Invalid checkout id");
    const intent = await this.repository.getOwnedIntent?.(userId, intentId);
    if (
      !intent ||
      (intent.environment && intent.environment !== this.config.environment)
    )
      throw new NotFoundException("Checkout not found");
    // Payment acceptance is not fulfillment. Only the canonical webhook/reconciler
    // can write fulfilled; redirects and query strings have no authority here.
    return {
      intentId: intent.id,
      productKey: intent.productKey,
      status: intent.status,
      fulfilled: intent.status === "fulfilled",
      renewalMode: intent.renewalMode,
      accessUntil:
        intent.status === "fulfilled" ? (intent.accessUntil ?? null) : null,
      expiresAt: intent.expiresAt,
    };
  }

  async getPublicApiCreditCatalog(userId: string): Promise<
    Array<{
      productKey: string;
      creditQuantity: number;
      amountMinor: number;
      currency: string;
      catalogVersion: number;
    }>
  > {
    if (!this.config.checkoutEnabled || !this.config.hostedCompletionEnabled) {
      return [];
    }
    if (!(await this.repository.hasActiveApiConsumer(userId))) return [];
    const products =
      (await this.repository.listEnabledApiCreditProducts?.(
        this.config.environment,
      )) ?? [];
    return products
      .filter((product) => isApiCreditProductKey(product.productKey))
      .map((product) => ({
        productKey: product.productKey,
        creditQuantity: product.creditQuantity!,
        amountMinor: product.expectedAmountMinor,
        currency: product.currency,
        catalogVersion: product.catalogVersion,
      }));
  }

  async createCheckout(
    rawAuthSubject: string,
    idempotencyKey: string,
    request: CreateCheckoutRequest,
    verifiedCustomer?: VerifiedCustomer,
  ): Promise<BillingCheckoutResult> {
    this.assertRequest(rawAuthSubject, idempotencyKey, request);
    this.assertCheckoutReady();

    const product = await this.repository.findEnabledProduct(
      request.productKey,
      this.config.environment,
    );
    this.assertProduct(product, request.productKey);
    const promotion = annualPassPromotion(
      product,
      this.config.annualPassSaleEnabled,
      this.clock.now(),
    );
    if (isCampaignPass(product.productKey) && !promotion) {
      const open = await this.repository.findOpenCampaignIntent?.(
        rawAuthSubject,
        this.config.environment,
        product.productKey,
        idempotencyKey,
      );
      if (open) return this.replayOpenIntent(open, product);
      throw new BadRequestException(
        "This annual pass offer is unavailable. Choose another plan.",
      );
    }

    if (isApiCreditProductKey(product.productKey)) {
      const isDeveloper =
        await this.repository.hasActiveApiConsumer(rawAuthSubject);
      if (!isDeveloper) {
        throw new ForbiddenException(
          "API credits are available only to developer API accounts.",
        );
      }
    }

    const customer =
      verifiedCustomer ??
      (await this.identityResolver.resolveCustomer(rawAuthSubject));
    if (customer.status !== "resolved" || !this.isEmail(customer.email)) {
      throw new BadRequestException("A verified billing email is required.");
    }

    let createdIntent: {
      intent: BillingCheckoutIntentRecord;
      created: boolean;
    };
    try {
      createdIntent = await this.repository.createOrReuseIntent({
        userId: rawAuthSubject,
        environment: this.config.environment,
        product,
        ...(promotion && { promotion }),
        idempotencyKey,
        returnSurface: request.returnSurface,
      });
    } catch (error) {
      throw new ConflictException(
        "This checkout conflicts with an existing purchase. Resume it or manage your subscription from your wallet.",
      );
    }

    const { intent, created } = createdIntent;
    this.assertIntentOwner(intent, rawAuthSubject);
    this.assertNotCooldownBlocked(intent.id);
    if (promotion && intent.expectedAmountMinor !== promotion.amountMinor) {
      throw new ConflictException(
        "The annual pass price has changed. Start a new checkout.",
      );
    }

    if (!created && promotion && intent.priceSource !== "fixed_campaign") {
      throw new ConflictException(
        "The existing checkout intent cannot be resumed. Start a new fixed-price checkout.",
      );
    }
    if (!created && intent.status === "open") {
      return this.replayOpenIntent(intent, product);
    }
    if (!created && intent.status !== "creating") {
      throw new ConflictException(
        "The existing checkout intent cannot be resumed.",
      );
    }

    if (created) {
      const decision = await this.rateLimiter.reserve(rawAuthSubject, {
        idempotencyKey,
        now: this.clock.now(),
      });
      if (!decision.allowed) {
        const retryAfterSeconds =
          decision.retryAfterSeconds ?? COOLDOWN_SECONDS;
        this.blockedIntentIds.set(
          intent.id,
          this.clock.now().getTime() + retryAfterSeconds * 1_000,
        );
        throw new HttpException(
          `Checkout cooldown active; try again in ${retryAfterSeconds} seconds.`,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    try {
      // Verify against the provider only after idempotency and cooldown checks,
      // so rejected attempts cannot force unbounded provider reads.
      await this.assertProviderProduct(product);
      if (
        promotion &&
        this.clock.now().getTime() >= Date.parse(promotion.expiresAt)
      ) {
        throw new ConflictException("The annual-pass promotion has ended.");
      }
      const session = await this.provider.createCheckoutSession({
        productId: product.providerProductId!,
        customer: {
          email: customer.email,
          ...(customer.name ? { name: customer.name } : {}),
          ...(customer.phoneNumber
            ? { phoneNumber: customer.phoneNumber }
            : {}),
        },
        billingCurrency: product.currency,
        paymentMethodTypes:
          product.renewalMode === "recurring"
            ? ["USD_CARD"]
            : toBachsPaymentMethodTypes(product.allowedPaymentMethods),
        successUrl: bachsCheckoutReturnUrl(intent.id, "success"),
        cancelUrl: bachsCheckoutReturnUrl(intent.id, "cancelled"),
        reference: intent.id,
        metadata: {
          edutu_intent_id: intent.id,
          product_key: product.productKey,
          ...(this.config.expectedOrganizationId && {
            organization_id: this.config.expectedOrganizationId,
          }),
          ...(this.config.hostedCompletionEnabled
            ? { edutu_user_id: rawAuthSubject }
            : {}),
        },
        idempotencyKey: this.providerCheckoutIdempotencyKey(intent.id),
      });
      this.assertHostedUrl(session.checkoutUrl, BACHS_CHECKOUT_ORIGIN);
      if (session.status !== "open") {
        throw new Error("Bachs did not create an open checkout session.");
      }
      if (
        promotion &&
        (session.promoCodeId ||
          session.currency !== product.currency ||
          !session.amount ||
          decimalToMinorUnits(session.amount, product.currency) !==
            BigInt(intent.expectedAmountMinor))
      ) {
        throw new Error("Bachs did not confirm the quoted annual pass price.");
      }
      await this.repository.attachProviderCheckout({
        intentId: intent.id,
        checkoutId: session.checkoutId,
        checkoutUrl: session.checkoutUrl,
        expiresAt: session.expiresAt,
      });
      return this.result(
        intent,
        product,
        session.checkoutUrl,
        session.expiresAt,
      );
    } catch (error) {
      if (this.isRetryable(error)) {
        throw new ServiceUnavailableException(
          "Bachs checkout is temporarily unavailable. Retry with the same idempotency key.",
        );
      }
      await this.repository.markIntentFailed(
        intent.id,
        this.failureCode(error),
      );
      if (
        (error as ProviderFailure | undefined)?.providerCode ===
        "CHECKOUT_RESTRICTION_LEAVES_NO_PAYMENT_METHOD"
      ) {
        throw new ConflictException(
          "No payment method is enabled for this plan yet. Please contact support.",
        );
      }
      throw new ConflictException(
        "Bachs could not create this checkout session.",
      );
    }
  }

  private async replayOpenIntent(
    intent: BillingCheckoutIntentRecord,
    product: BillingCheckoutProduct,
  ): Promise<BillingCheckoutResult> {
    if (
      intent.expiresAt &&
      new Date(intent.expiresAt).getTime() <= this.clock.now().getTime()
    ) {
      throw new ConflictException(
        "The existing checkout has expired. Start a new checkout.",
      );
    }
    if (intent.providerCheckoutUrl && intent.expiresAt) {
      this.assertHostedUrl(intent.providerCheckoutUrl, BACHS_CHECKOUT_ORIGIN);
      return this.result(
        intent,
        product,
        intent.providerCheckoutUrl,
        intent.expiresAt,
      );
    }
    if (!intent.providerCheckoutId) {
      throw new ConflictException(
        "The checkout intent is missing its provider session.",
      );
    }

    try {
      const session = await this.provider.getCheckoutSession(
        intent.providerCheckoutId,
      );
      this.assertHostedUrl(session.checkoutUrl, BACHS_CHECKOUT_ORIGIN);
      if (session.status !== "open") {
        throw new Error("Bachs checkout session is no longer open.");
      }
      return this.result(
        intent,
        product,
        session.checkoutUrl,
        session.expiresAt,
      );
    } catch (error) {
      if (this.isRetryable(error)) {
        throw new ServiceUnavailableException(
          "Bachs checkout is temporarily unavailable. Retry with the same idempotency key.",
        );
      }
      throw new ConflictException(
        "The existing Bachs checkout session is unavailable.",
      );
    }
  }

  private assertRequest(
    rawAuthSubject: string,
    idempotencyKey: string,
    request: CreateCheckoutRequest,
  ): void {
    if (!rawAuthSubject?.trim()) {
      throw new BadRequestException("Missing authenticated billing user.");
    }
    if (!idempotencyKey?.trim() || idempotencyKey.length > 255) {
      throw new BadRequestException("Idempotency-Key is required.");
    }
    if (!request || !request.productKey?.trim()) {
      throw new BadRequestException("productKey is required.");
    }
    if (request.returnSurface !== "web" && request.returnSurface !== "pwa") {
      throw new BadRequestException("Unsupported checkout return surface.");
    }
  }

  private assertProduct(
    product: BillingCheckoutProduct | null,
    productKey: string,
  ): asserts product is BillingCheckoutProduct {
    if (!product || product.productKey !== productKey) {
      throw new BadRequestException("This billing product is unavailable.");
    }
    if (product.provider && product.provider !== "bachs") {
      throw new BadRequestException(
        "This billing product is not available through Bachs.",
      );
    }
    if (
      product.environment &&
      product.environment !== this.config.environment
    ) {
      throw new BadRequestException(
        "This billing product is configured for another environment.",
      );
    }
    if (
      !product.providerProductId ||
      !/^prod_[A-Za-z0-9_-]+$/.test(product.providerProductId) ||
      (isApiCreditProductKey(product.productKey) &&
        this.config.productMappings[product.productKey] !==
          product.providerProductId)
    ) {
      throw new BadRequestException(
        "This billing product is not correctly configured.",
      );
    }
    if (
      !Number.isSafeInteger(product.expectedAmountMinor) ||
      product.expectedAmountMinor < 0 ||
      (product.expectedAmountMinor === 0 && !product.isFree)
    ) {
      throw new BadRequestException(
        "This billing product has an invalid amount.",
      );
    }
    if (
      !/^[A-Z]{3}$/.test(product.currency) ||
      !product.allowedPaymentMethods.length
    ) {
      throw new BadRequestException(
        "This billing product has invalid payment settings.",
      );
    }

    if (
      this.config.hostedCompletionEnabled &&
      !this.isHostedFulfillableProduct(product)
    ) {
      throw new BadRequestException(
        "This product does not support verified hosted fulfillment yet.",
      );
    }

    if (isApiCreditProductKey(product.productKey)) {
      try {
        assertApiCreditProductContract(product);
      } catch {
        throw new BadRequestException(
          "This API credit product is not correctly configured.",
        );
      }

      const configured = this.config.productCatalog?.[product.productKey];
      if (
        !configured ||
        configured.environment !== this.config.environment ||
        configured.providerProductId !== product.providerProductId ||
        configured.expectedAmountMinor !== product.expectedAmountMinor ||
        configured.currency !== product.currency
      ) {
        throw new BadRequestException(
          "This API credit product is not correctly configured.",
        );
      }
    }
  }

  private async assertProviderProduct(
    product: BillingCheckoutProduct,
  ): Promise<void> {
    let current;
    try {
      current = await this.provider.getProduct(product.providerProductId!);
    } catch (error) {
      const failure = error as ProviderFailure | undefined;
      throw new ProductVerificationUnavailableException(
        "Bachs could not verify the current product price. Retry shortly.",
        Boolean(failure?.retryable),
      );
    }

    let currentAmount: bigint;
    try {
      currentAmount = decimalToMinorUnits(
        current.price.amount,
        current.price.currency,
      );
    } catch {
      throw new ProductVerificationUnavailableException(
        "Bachs returned an invalid product price. Checkout is unavailable.",
      );
    }

    const expectsRecurring = product.renewalMode === "recurring";
    if (
      current.id !== product.providerProductId ||
      current.status.toLowerCase() !== "active" ||
      current.price.priceType.toLowerCase() !== "fixed" ||
      (current.billingCycle !== null) !== expectsRecurring ||
      (expectsRecurring &&
        !matchesBachsCadence(current.billingCycle, product.cadence)) ||
      current.price.currency.toUpperCase() !== product.currency.toUpperCase() ||
      currentAmount !== BigInt(product.expectedAmountMinor)
    )
      throw new ProductVerificationUnavailableException(
        "This plan’s Bachs product no longer matches its approved price. Checkout is paused while the catalog is reviewed.",
      );
  }

  private isHostedFulfillableProduct(product: BillingCheckoutProduct): boolean {
    if (product.renewalMode === "recurring") {
      return (
        product.fulfillmentKind === "pro" &&
        isSubscriptionProductKey(product.productKey) &&
        product.validityDays === null &&
        product.currency === "USD" &&
        ["weekly", "monthly", "yearly"].includes(product.cadence ?? "") &&
        product.allowedPaymentMethods.length === 1 &&
        product.allowedPaymentMethods[0] === "card"
      );
    }
    if (product.renewalMode !== "one_time") return false;
    if (product.fulfillmentKind === "credits") {
      return (
        Number.isSafeInteger(product.creditQuantity) &&
        (product.creditQuantity ?? 0) > 0 &&
        product.validityDays === null
      );
    }
    return (
      product.fulfillmentKind === "pro" &&
      isSubscriptionProductKey(product.productKey) &&
      Number.isInteger(product.validityDays) &&
      (product.validityDays ?? 0) > 0
    );
  }

  private assertIntentOwner(
    intent: BillingCheckoutIntentRecord,
    rawAuthSubject: string,
  ): void {
    if (intent.userId !== rawAuthSubject) {
      throw new ConflictException(
        "The checkout intent belongs to another user.",
      );
    }
  }

  private assertNotCooldownBlocked(intentId: string): void {
    const blockedUntil = this.blockedIntentIds.get(intentId);
    if (!blockedUntil) return;
    if (blockedUntil <= this.clock.now().getTime()) {
      this.blockedIntentIds.delete(intentId);
      return;
    }
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((blockedUntil - this.clock.now().getTime()) / 1_000),
    );
    throw new HttpException(
      `Checkout cooldown active; try again in ${retryAfterSeconds} seconds.`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  private result(
    intent: BillingCheckoutIntentRecord,
    product: BillingCheckoutProduct,
    checkoutUrl: string,
    expiresAt: string,
  ): BillingCheckoutResult {
    return {
      intentId: intent.id,
      checkoutUrl,
      expiresAt,
      status: "open",
      renewalMode: product.renewalMode,
      productSnapshot: {
        ...this.snapshot(product),
        expectedAmountMinor: intent.expectedAmountMinor,
      },
    };
  }

  private snapshot(product: BillingCheckoutProduct): BillingProductSnapshot {
    return {
      productKey: product.productKey,
      providerProductId: product.providerProductId!,
      fulfillmentKind: product.fulfillmentKind,
      renewalMode: product.renewalMode,
      expectedAmountMinor: product.expectedAmountMinor,
      currency: product.currency,
      cadence: product.cadence,
      creditQuantity: product.creditQuantity,
      validityDays: product.validityDays,
      allowedPaymentMethods: product.allowedPaymentMethods,
      catalogVersion: product.catalogVersion,
    };
  }

  private providerCheckoutIdempotencyKey(intentId: string): string {
    return `bachs_checkout_${intentId}`;
  }

  private assertHostedUrl(value: string, expectedOrigin: string): void {
    try {
      const url = new URL(value);
      if (url.origin !== expectedOrigin || url.username || url.password)
        throw new Error("invalid origin");
    } catch {
      throw new Error("Bachs returned an untrusted hosted URL.");
    }
  }

  private isEmail(value: string): boolean {
    return /^\S+@\S+\.\S+$/.test(value);
  }

  private isRetryable(error: unknown): boolean {
    return Boolean((error as ProviderFailure | undefined)?.retryable);
  }

  private failureCode(error: unknown): string {
    const providerCode = (error as ProviderFailure | undefined)?.providerCode;
    if (
      typeof providerCode === "string" &&
      /^[a-z0-9_:-]{1,80}$/i.test(providerCode)
    ) {
      return providerCode;
    }
    const code = (error as ProviderFailure | undefined)?.code;
    return typeof code === "string" && /^[a-z0-9_:-]{1,80}$/i.test(code)
      ? code
      : "provider_error";
  }
}

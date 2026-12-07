import { Inject, Injectable, Logger } from "@nestjs/common";
import { BILLING_RECONCILIATION_OPTIONS } from "./reconciliation/reconciliation.types";
import { logSafeObservability } from "../edutu-api/edutu-api-usage.service";
import type {
  BillingReconciliationStore,
  ProviderReadAdapter,
  ReconciliationEnvironment,
  ReconciliationPage,
  ReconciliationPayment,
  ReconciliationQuote,
  ReconciliationProvider,
  ReconciliationRepairInput,
  ReconciliationRepairResult,
  ReconciliationResultMetric,
  ReconciliationRunResult,
} from "./reconciliation/reconciliation.types";

type Repair = (
  input: ReconciliationRepairInput,
) => Promise<ReconciliationRepairResult>;

const RECENT_WINDOW_MS = 15 * 60_000;
const DEFAULT_MAX_PAGES = 100;

@Injectable()
export class BillingReconciliationService {
  private readonly logger = new Logger(BillingReconciliationService.name);

  constructor(
    @Inject(BILLING_RECONCILIATION_OPTIONS)
    private readonly options: {
      adapters: ProviderReadAdapter[];
      store: BillingReconciliationStore;
      repair: Repair;
      checkoutEnabled: boolean;
      expectedOrganizationId?: string;
      expectedAmountMinor?: bigint;
      expectedCurrency?: string;
      expectedProductKey?: string;
      expectedProducts?: Readonly<
        Record<
          string,
          { amountMinor: bigint; currency: string; creditQuantity: number }
        >
      >;
      maxPages?: number;
      maxReadAttempts?: number;
    },
  ) {}

  async reconcileRecent(
    input: { now?: Date } = {},
  ): Promise<ReconciliationRunResult> {
    const now = input.now ?? new Date();
    const since = new Date(now.getTime() - RECENT_WINDOW_MS);
    await this.options.store.listRecentIntents({
      since,
      until: now,
      statuses: ["open", "pending", "failed"],
    });
    await this.options.store.listRecentEvents({
      since,
      until: now,
      statuses: ["received", "retrying", "dead_letter"],
    });
    const result = await this.scanProviders(now, false);
    this.logRun("recent", result);
    return result;
  }

  async purgeExpiredProviderPayloads(): Promise<number> {
    return this.options.store.purgeExpiredRawPayloads?.() ?? 0;
  }

  async reconcileDaily(
    input: { now?: Date } = {},
  ): Promise<ReconciliationRunResult> {
    const now = input.now ?? new Date();
    const result = await this.scanProviders(now, true);
    this.logRun("daily", result);
    return result;
  }

  private logRun(category: string, result: ReconciliationRunResult): void {
    logSafeObservability(
      this.logger,
      "billing_reconciliation_run",
      {
        category,
        outcome: result.providerErrors > 0 ? "degraded" : "completed",
        repaired: result.repaired,
        reviewCases: result.reviewCases,
        duplicates: result.duplicates,
        providerErrors: result.providerErrors,
      },
      result.providerErrors > 0 ? "warn" : "log",
    );
  }

  private async scanProviders(
    now: Date,
    includeAllResources: boolean,
  ): Promise<ReconciliationRunResult> {
    const result: ReconciliationRunResult = {
      repaired: 0,
      reviewCases: 0,
      duplicates: 0,
      providerErrors: 0,
      checkoutEnabled: this.options.checkoutEnabled,
      metrics: [],
    };

    for (const adapter of this.options.adapters) {
      const providerResult = await this.scanAdapter(
        adapter,
        now,
        includeAllResources,
      );
      result.repaired += providerResult.repaired;
      result.reviewCases += providerResult.reviewCases;
      result.duplicates += providerResult.duplicates;
      result.providerErrors += providerResult.providerErrors;
      result.metrics.push(...providerResult.metrics);
    }
    return result;
  }

  private async scanAdapter(
    adapter: ProviderReadAdapter,
    now: Date,
    includeAllResources: boolean,
  ): Promise<ReconciliationRunResult> {
    const result: ReconciliationRunResult = {
      repaired: 0,
      reviewCases: 0,
      duplicates: 0,
      providerErrors: 0,
      checkoutEnabled: this.options.checkoutEnabled,
      metrics: [],
    };
    const seenCursors = new Set<string>();
    const seenResources = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;
    while (pages++ < (this.options.maxPages ?? DEFAULT_MAX_PAGES)) {
      let response: ReconciliationPage<ReconciliationPayment>;
      try {
        response = await this.readWithRetry(adapter, cursor);
      } catch (error) {
        result.providerErrors += 1;
        this.addMetric(result.metrics, "provider_outage", adapter, 1);
        this.logger.warn(
          `Billing reconciliation read failed for ${adapter.provider}/${adapter.environment}: ${this.safeError(error)}`,
        );
        break;
      }

      await this.options.store.listLocalGrants({
        provider: adapter.provider,
        environment: adapter.environment,
      });
      for (const payment of response.items) {
        if (
          !includeAllResources &&
          Date.parse(payment.occurredAt) < now.getTime() - RECENT_WINDOW_MS
        )
          continue;
        const outcome = await this.inspectPayment(
          adapter,
          payment,
          seenResources,
        );
        result.repaired += outcome.repaired;
        result.reviewCases += outcome.reviewCases;
        result.duplicates += outcome.duplicates;
        if (outcome.metric)
          this.addMetric(result.metrics, outcome.metric, adapter, 1);
      }

      if (
        !response.hasMore ||
        !response.nextCursor ||
        seenCursors.has(response.nextCursor)
      )
        break;
      seenCursors.add(response.nextCursor);
      cursor = response.nextCursor;
    }
    return result;
  }

  private async readWithRetry(
    adapter: ProviderReadAdapter,
    cursor: string | undefined,
  ): Promise<ReconciliationPage<ReconciliationPayment>> {
    const attempts = this.options.maxReadAttempts ?? 2;
    let lastError: unknown;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        return await adapter.listPayments({
          cursor,
          signal: AbortSignal.timeout(10_000),
        });
      } catch (error) {
        lastError = error;
        if (!this.isRetryable(error) || attempt === attempts - 1) throw error;
      }
    }
    throw lastError;
  }

  private async inspectPayment(
    adapter: ProviderReadAdapter,
    payment: ReconciliationPayment,
    seenResources: Set<string>,
  ): Promise<{
    repaired: number;
    reviewCases: number;
    duplicates: number;
    metric?: string;
  }> {
    if (seenResources.has(payment.id))
      return { repaired: 0, reviewCases: 0, duplicates: 0 };
    seenResources.add(payment.id);
    const { store } = this.options;
    const exists = await store.hasResource({
      provider: adapter.provider,
      environment: adapter.environment,
      resourceId: payment.id,
    });
    let quote: ReconciliationQuote | null = null;
    let category: string | undefined;
    if (adapter.provider === "bachs") {
      quote = payment.checkoutIntentId
        ? await store.findCheckoutQuote(
            adapter.environment,
            payment.checkoutIntentId,
          )
        : null;
      // Historical recorded charges can predate hosted checkout intents.
      if (exists && !quote)
        return { repaired: 0, reviewCases: 0, duplicates: 0 };
      category = this.classifyQuotedPayment(
        payment,
        adapter.environment,
        quote,
        exists,
      );
    } else {
      category = this.classify(payment, adapter.environment);
    }
    if (
      !category &&
      (exists ||
        (quote?.hasSubscriptionGrant && quote.renewalMode === "recurring"))
    ) {
      return { repaired: 0, reviewCases: 0, duplicates: 0 };
    }
    if (
      !category &&
      quote &&
      (quote.creditQuantity <= 0 ||
        !["open", "processing", "paid"].includes(quote.status))
    ) {
      category = "paid_without_grant";
    }
    if (category) return this.openReview(adapter, payment, category);

    const repair = await this.options.repair({
      provider: adapter.provider,
      environment: adapter.environment,
      providerResourceId: payment.id,
      source: "reconciliation",
      provenance: { reason: "deterministic_missing_provider_event" },
      userId: quote?.userId ?? payment.userId ?? undefined,
      productKey: quote?.productKey ?? payment.productKey ?? undefined,
      amountMinor: payment.amountMinor,
      currency: payment.currency,
      eventId: payment.eventId,
      creditQuantity: quote?.creditQuantity ?? this.creditQuantity(payment),
      checkoutIntentId: payment.checkoutIntentId ?? undefined,
      metadata: payment.metadata,
    });
    if (repair.status === "duplicate") {
      return {
        repaired: 0,
        reviewCases: 0,
        duplicates: 1,
        metric: "duplicate_repair",
      };
    }
    if (repair.status === "skipped")
      return this.openReview(adapter, payment, "paid_without_grant");
    return {
      repaired: 1,
      reviewCases: 0,
      duplicates: 0,
      metric: "missing_provider_event",
    };
  }

  private async openReview(
    adapter: ProviderReadAdapter,
    payment: ReconciliationPayment,
    category: string,
  ) {
    const created = await this.options.store.createReviewCase({
      provider: adapter.provider,
      environment: adapter.environment,
      category,
      providerResourceId: payment.id,
      details: this.redact(payment.metadata),
    });
    return {
      repaired: 0,
      reviewCases: created === false ? 0 : 1,
      duplicates: 0,
      metric: category,
    };
  }

  private classifyQuotedPayment(
    payment: ReconciliationPayment,
    environment: ReconciliationEnvironment,
    quote: ReconciliationQuote | null,
    recorded: boolean,
  ): string | undefined {
    if (!quote) return "checkout_intent_not_found";
    if (payment.reference && payment.reference !== payment.checkoutIntentId)
      return "intent_reference_mismatch";
    if (payment.environment && payment.environment !== environment)
      return "environment_mismatch";
    if (
      !["succeeded", "success", "paid", "completed"].includes(
        payment.status.toLowerCase(),
      )
    )
      return "payment_not_successful";
    if (
      (payment.userId && payment.userId !== quote.userId) ||
      [payment.metadata.edutu_user_id, payment.metadata.user_id].some(
        (id) => id != null && id !== quote.userId,
      )
    )
      return "identity_mismatch";
    if (
      (payment.productKey && payment.productKey !== quote.productKey) ||
      (payment.providerProductId &&
        payment.providerProductId !== quote.providerProductId)
    )
      return "product_mismatch";
    if (
      payment.providerCheckoutId &&
      payment.providerCheckoutId !== quote.providerCheckoutId
    )
      return "checkout_mismatch";
    if (payment.amountMinor !== quote.amountMinor) return "amount_mismatch";
    if (payment.currency.toUpperCase() !== quote.currency.toUpperCase())
      return "currency_mismatch";
    if (
      this.options.expectedOrganizationId &&
      payment.organizationId &&
      payment.organizationId !== this.options.expectedOrganizationId
    )
      return "organization_mismatch";
    if (
      recorded ||
      (quote.hasSubscriptionGrant && quote.renewalMode === "recurring")
    )
      return;
    // Automatic repair requires the complete provider evidence. Incomplete
    // historical list entries go to a single review case.
    if (!payment.userId) return "identity_mismatch";
    if (!payment.providerCheckoutId || !payment.providerProductId)
      return "checkout_evidence_incomplete";
    if (this.options.expectedOrganizationId && !payment.organizationId)
      return "organization_mismatch";
    if (payment.refundClassification && payment.refundClassification !== "none")
      return "refund_classification_ambiguous";
  }

  private classify(
    payment: ReconciliationPayment,
    expectedEnvironment: ReconciliationEnvironment,
  ): string | undefined {
    if (
      !["succeeded", "success", "paid", "completed"].includes(
        payment.status.toLowerCase(),
      )
    ) {
      return "payment_not_successful";
    }
    if (!payment.userId) return "identity_mismatch";
    if (
      this.options.expectedOrganizationId &&
      payment.organizationId !== this.options.expectedOrganizationId
    ) {
      return "organization_mismatch";
    }
    if (this.options.expectedProducts) {
      const expectedProduct = payment.productKey
        ? this.options.expectedProducts[payment.productKey]
        : undefined;
      if (!expectedProduct) return "product_mismatch";
      if (payment.amountMinor !== expectedProduct.amountMinor) {
        return "amount_mismatch";
      }
      if (
        payment.currency.toUpperCase() !==
        expectedProduct.currency.toUpperCase()
      ) {
        return "currency_mismatch";
      }
    } else {
      const expectedAmount = this.options.expectedAmountMinor ?? 1_200n;
      if (payment.amountMinor !== expectedAmount) return "amount_mismatch";
      const expectedProduct =
        this.options.expectedProductKey ?? "pro_monthly_pass";
      if (payment.productKey !== expectedProduct) return "product_mismatch";
      if (
        this.options.expectedCurrency &&
        payment.currency.toUpperCase() !==
          this.options.expectedCurrency.toUpperCase()
      ) {
        return "currency_mismatch";
      }
    }
    if (payment.environment && payment.environment !== expectedEnvironment)
      return "environment_mismatch";
    if (payment.refundClassification === "unknown")
      return "refund_classification_ambiguous";
    return undefined;
  }

  private creditQuantity(payment: ReconciliationPayment): number | undefined {
    const value = payment.metadata.credit_quantity ?? payment.metadata.credits;
    return typeof value === "number" && Number.isSafeInteger(value)
      ? value
      : undefined;
  }

  private addMetric(
    metrics: ReconciliationResultMetric[],
    category: string,
    adapter: Pick<ProviderReadAdapter, "provider" | "environment">,
    count: number,
  ) {
    const current = metrics.find(
      (item) =>
        item.category === category &&
        item.provider === adapter.provider &&
        item.environment === adapter.environment,
    );
    if (current) current.count += count;
    else
      metrics.push({
        category,
        provider: adapter.provider,
        environment: adapter.environment,
        count,
      });
  }

  private isRetryable(error: unknown): boolean {
    return Boolean(
      error &&
      typeof error === "object" &&
      (error as { retryable?: unknown }).retryable === true,
    );
  }

  private safeError(error: unknown): string {
    return error instanceof Error
      ? error.message.slice(0, 200)
      : "unknown provider error";
  }

  private redact(value: Record<string, unknown>): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (/email|url|token|secret|raw|authorization/i.test(key)) continue;
      if (typeof item === "string") result[key] = item.slice(0, 200);
      else if (
        typeof item === "number" ||
        typeof item === "boolean" ||
        item === null
      )
        result[key] = item;
    }
    return result;
  }
}

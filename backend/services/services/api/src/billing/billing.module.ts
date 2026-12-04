import { MobileWalletController } from "./mobile-wallet.controller";
import { MobileWalletService } from "./mobile-wallet.service";
import { BillingPayShellController } from "./billing-pay-shell.controller";
import { BillingPayShellService } from "./billing-pay-shell.service";
import {
  BillingPayShellPersistence,
  BILLING_PAY_SHELL_DATABASE,
} from "./billing-pay-shell.persistence";
import { Module } from "@nestjs/common";
import { SettingsModule } from "../settings/settings.module";
import { db } from "../db";
import {
  BillingCheckoutService,
  CachedBillingCheckoutRateLimiter,
  ProfileBillingCustomerIdentityResolver,
} from "./billing-checkout.service";
import { BillingController } from "./billing.controller";
import { BillingPortalService } from "./billing-portal.service";
import { BillingCatalogAdminService } from "./billing-catalog-admin.service";
import { BillingRepository } from "./billing.repository";
import { BachsClient } from "./providers/bachs/bachs.client";
import { loadBachsConfig } from "./providers/bachs/bachs.config";
import { BillingService } from "./billing.service";
import { BillingEventsRepository } from "./billing-events.repository";
import {
  BILLING_EVENTS_DATABASE,
  PostgresBillingEventsPersistence,
} from "./billing-events.persistence";
import { BachsWebhookService } from "./bachs-webhook.service";
import {
  REVENUECAT_WEBHOOK_SERVICES,
  RevenueCatWebhookService,
} from "./revenuecat-webhook.service";
import { loadRevenueCatDeliveryConfigs } from "./providers/revenuecat/revenuecat.config";
import { BillingReconciliationScheduler } from "./billing-reconciliation.scheduler";
import { BillingReconciliationService } from "./billing-reconciliation.service";
import {
  BachsReconciliationAdapter,
  BillingReconciliationRepair,
  BillingReconciliationStoreService,
  PaystackReconciliationAdapter,
  PostgresRevenueCatReconciliationPersistence,
  RevenueCatReconciliationAdapter,
} from "./billing-reconciliation.providers";
import {
  PostgresRevenueCatIdentityResolver,
  PostgresRevenueCatLifecycleApplier,
  REVENUECAT_IDENTITY_RESOLVER,
  REVENUECAT_LIFECYCLE_APPLIER,
  REVENUECAT_PROCESSOR_DATABASE,
  RevenueCatEventProcessor,
  RevenueCatEventScheduler,
} from "./revenuecat-event.processor";
import { RevenueCatClient } from "./providers/revenuecat/revenuecat.client";
import {
  REVENUECAT_RECONCILIATION_ADAPTER,
  RevenueCatReconciliationScheduler,
} from "./revenuecat-reconciliation.scheduler";
import { BILLING_RECONCILIATION_OPTIONS } from "./reconciliation/reconciliation.types";
import {
  API_CREDIT_PRODUCT_QUANTITIES,
  type BillingProductCatalogEntry,
} from "./types/billing-checkout.types";
import {
  CREDIT_PURCHASE_DATABASE,
  CreditPurchaseService,
} from "./credit-purchase.service";
import {
  BACHS_CHECKOUT_CONFIG,
  BACHS_CHECKOUT_PROVIDER,
  BACHS_CHECKOUT_REPOSITORY,
  BACHS_PORTAL_PROVIDER,
  BACHS_PORTAL_REPOSITORY,
  BILLING_CLOCK,
  BILLING_CUSTOMER_IDENTITY_RESOLVER,
  BILLING_RATE_LIMITER,
  BACHS_WEBHOOK_SERVICE,
} from "./types/billing-checkout.types";

@Module({
  imports: [SettingsModule],
  controllers: [
    BillingController,
    BillingPayShellController,
    MobileWalletController,
  ],
  providers: [
    MobileWalletService,
    BillingService,
    BillingReconciliationScheduler,
    BachsReconciliationAdapter,
    PaystackReconciliationAdapter,
    BillingReconciliationStoreService,
    BillingReconciliationRepair,
    {
      provide: BILLING_RECONCILIATION_OPTIONS,
      useFactory: (bachsAdapter, paystackAdapter, store, repair, config) => ({
        adapters: [bachsAdapter, paystackAdapter],
        store,
        repair: (input) => repair.repair(input),
        checkoutEnabled: config.checkoutEnabled,
        expectedOrganizationId: config.expectedOrganizationId,
        expectedProducts: config.productCatalog
          ? Object.fromEntries(
              Object.entries(config.productCatalog).map(
                ([productKey, rawEntry]) => {
                  const entry = rawEntry as BillingProductCatalogEntry;
                  return [
                    productKey,
                    {
                      amountMinor: BigInt(entry.expectedAmountMinor),
                      currency: entry.currency,
                      creditQuantity:
                        API_CREDIT_PRODUCT_QUANTITIES[
                          productKey as keyof typeof API_CREDIT_PRODUCT_QUANTITIES
                        ],
                    },
                  ];
                },
              ),
            )
          : undefined,
      }),
      inject: [
        BachsReconciliationAdapter,
        PaystackReconciliationAdapter,
        BillingReconciliationStoreService,
        BillingReconciliationRepair,
        BACHS_CHECKOUT_CONFIG,
      ],
    },
    BillingReconciliationService,
    {
      provide: REVENUECAT_PROCESSOR_DATABASE,
      useValue: db,
    },
    PostgresRevenueCatIdentityResolver,
    PostgresRevenueCatLifecycleApplier,
    {
      provide: REVENUECAT_IDENTITY_RESOLVER,
      useExisting: PostgresRevenueCatIdentityResolver,
    },
    {
      provide: REVENUECAT_LIFECYCLE_APPLIER,
      useExisting: PostgresRevenueCatLifecycleApplier,
    },
    RevenueCatEventProcessor,
    RevenueCatEventScheduler,
    PostgresRevenueCatReconciliationPersistence,
    {
      provide: REVENUECAT_RECONCILIATION_ADAPTER,
      useFactory: (
        persistence: PostgresRevenueCatReconciliationPersistence,
      ) => {
        const secretApiKey = process.env.REVENUECAT_SECRET_API_KEY?.trim();
        return secretApiKey
          ? new RevenueCatReconciliationAdapter(
              new RevenueCatClient({ secretApiKey }),
              persistence,
            )
          : null;
      },
      inject: [PostgresRevenueCatReconciliationPersistence],
    },
    RevenueCatReconciliationScheduler,
    CreditPurchaseService,
    {
      provide: BILLING_EVENTS_DATABASE,
      useValue: db,
    },
    PostgresBillingEventsPersistence,
    {
      provide: BillingEventsRepository,
      useFactory: (persistence: PostgresBillingEventsPersistence) =>
        new BillingEventsRepository(persistence),
      inject: [PostgresBillingEventsPersistence],
    },
    {
      provide: REVENUECAT_WEBHOOK_SERVICES,
      useFactory: (events: BillingEventsRepository) => {
        const configs = loadRevenueCatDeliveryConfigs();
        return {
          sandbox: new RevenueCatWebhookService(configs.sandbox, events),
          production: new RevenueCatWebhookService(configs.production, events),
        };
      },
      inject: [BillingEventsRepository],
    },
    {
      provide: CREDIT_PURCHASE_DATABASE,
      useValue: db,
    },
    { provide: BILLING_PAY_SHELL_DATABASE, useValue: db },
    BillingPayShellPersistence,
    BillingPayShellService,
    BillingRepository,
    BillingCatalogAdminService,
    BillingCheckoutService,
    BillingPortalService,
    ProfileBillingCustomerIdentityResolver,
    CachedBillingCheckoutRateLimiter,
    {
      provide: BACHS_CHECKOUT_CONFIG,
      useFactory: () => {
        const config = loadBachsConfig();
        return {
          ...config,
          annualPassSaleEnabled: process.env.BACHS_YEAR50_ENABLED === "true",
          // Direct Bachs checkout is available only when the provider API and
          // signed fulfillment webhooks are configured for the same environment.
          // The optional Edutu account shell is not part of purchase readiness.
          hostedCompletionEnabled:
            config.checkoutEnabled && config.webhookEnabled,
        };
      },
    },
    {
      provide: BACHS_CHECKOUT_PROVIDER,
      useFactory: (config) => new BachsClient(config),
      inject: [BACHS_CHECKOUT_CONFIG],
    },
    {
      provide: BACHS_WEBHOOK_SERVICE,
      useFactory: (config, creditPurchaseService) =>
        config.webhookEnabled
          ? new BachsWebhookService(config, { creditPurchaseService })
          : null,
      inject: [BACHS_CHECKOUT_CONFIG, CreditPurchaseService],
    },
    {
      provide: BACHS_PORTAL_PROVIDER,
      useExisting: BACHS_CHECKOUT_PROVIDER,
    },
    {
      provide: BACHS_CHECKOUT_REPOSITORY,
      useExisting: BillingRepository,
    },
    {
      provide: BACHS_PORTAL_REPOSITORY,
      useExisting: BillingRepository,
    },
    {
      provide: BILLING_CUSTOMER_IDENTITY_RESOLVER,
      useExisting: ProfileBillingCustomerIdentityResolver,
    },
    {
      provide: BILLING_CLOCK,
      useValue: { now: () => new Date() },
    },
    {
      provide: BILLING_RATE_LIMITER,
      useExisting: CachedBillingCheckoutRateLimiter,
    },
  ],
  exports: [BillingService],
})
export class BillingModule {}

import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { CommonModule } from './common/common.module';
import { AuthGuard } from './common/auth.guard';
import { ObservabilityInterceptor } from './common/observability.interceptor';
import { AuthModule } from './modules/auth/auth.module';
import { TenantsModule } from './modules/tenants/tenants.module';
import { DeveloperModule } from './modules/developer/developer.module';
import { BankingIntegrationModule } from './modules/banking-integration/banking-integration.module';
import { AccountsModule } from './modules/accounts/accounts.module';
import { BeneficiariesModule } from './modules/beneficiaries/beneficiaries.module';
import { FraudModule } from './modules/fraud/fraud.module';
import { WebhooksModule } from './modules/webhooks/webhooks.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { InsightsModule } from './modules/insights/insights.module';
import { AiModule } from './modules/ai/ai.module';
import { VoiceModule } from './modules/voice/voice.module';
import { BillingModule } from './modules/billing/billing.module';
import { ObservabilityModule } from './modules/observability/observability.module';

@Module({
  imports: [
    CommonModule,
    AuthModule,
    TenantsModule,
    DeveloperModule,
    BankingIntegrationModule,
    AccountsModule,
    BeneficiariesModule,
    FraudModule,
    WebhooksModule,
    PaymentsModule,
    InsightsModule,
    AiModule,
    VoiceModule,
    BillingModule,
    ObservabilityModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_INTERCEPTOR, useClass: ObservabilityInterceptor },
  ],
})
export class AppModule {}

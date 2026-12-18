import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsArray, IsEmail, IsNumberString, IsOptional, IsString } from 'class-validator';
import { encryptSecret, hashPassword } from '@louiai/security';
import { RequestContext } from '@louiai/shared-types';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { PlatformOnly, RequirePermissions } from '../../common/auth.guard';

class CreateTenantDto {
  @IsString()
  slug!: string;

  @IsString()
  name!: string;

  @IsString()
  legalName!: string;

  @IsString()
  institutionType!: string;

  @IsEmail()
  contactEmail!: string;

  @IsOptional()
  @IsString()
  adminFullName?: string;

  @IsOptional()
  @IsString()
  adminPassword?: string;

  @IsOptional()
  @IsString()
  jurisdictionCountry?: string;

  @IsOptional()
  @IsArray()
  supportedCurrencies?: string[];

  @IsOptional()
  @IsArray()
  supportedLanguages?: string[];

  @IsOptional()
  @IsString()
  planCode?: string;
}

class ConfigureIntegrationDto {
  @IsString()
  providerCode!: string;

  @IsString()
  providerName!: string;

  @IsString()
  providerCategory!: string;

  @IsString()
  baseUrl!: string;

  @IsOptional()
  @IsString()
  authType?: string;

  @IsOptional()
  credentials?: Record<string, unknown>;
}

class UpdateInstitutionSettingsDto {
  @IsOptional()
  @IsArray()
  supportedCurrencies?: string[];

  @IsOptional()
  @IsArray()
  supportedLanguages?: string[];

  @IsOptional()
  @IsArray()
  paymentPermissions?: string[];

  @IsOptional()
  @IsNumberString()
  dailyTransactionLimit?: string;

  @IsOptional()
  @IsNumberString()
  singleTransactionLimit?: string;

  @IsOptional()
  aiConfig?: Record<string, unknown>;

  @IsOptional()
  voiceConfig?: Record<string, unknown>;
}

class UpdatePlanPricingDto {
  @IsOptional()
  @IsNumberString()
  monthlyPrice?: string;

  @IsOptional()
  @IsNumberString()
  annualPrice?: string;

  @IsOptional()
  @IsNumberString()
  overageApiPer1k?: string;

  @IsOptional()
  @IsNumberString()
  overageAiPer1k?: string;

  @IsOptional()
  @IsNumberString()
  overageVoicePerMin?: string;
}

@Injectable()
export class TenantService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listAllTenants() {
    return this.prisma.tenant.findMany({
      include: {
        institution: true,
        subscriptions: { include: { plan: true }, take: 1, orderBy: { createdAt: 'desc' } },
        _count: {
          select: { customers: true, paymentIntents: true, apiApplications: true, fraudAlerts: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createTenant(dto: CreateTenantDto, actorUserId?: string) {
    const existing = await this.prisma.tenant.findUnique({ where: { slug: dto.slug } });
    if (existing) throw new BadRequestException(`Tenant slug '${dto.slug}' already exists`);

    const tenant = await this.prisma.tenant.create({
      data: {
        slug: dto.slug.toLowerCase().trim(),
        name: dto.name,
        status: 'ACTIVE',
        environment: 'SANDBOX',
        supportedCurrencies: dto.supportedCurrencies || ['USD', 'ZiG'],
        supportedLanguages: dto.supportedLanguages || ['en', 'sn', 'nd'],
        aiConfig: { provider: 'nvidia-nim', model: 'meta/llama-3.1-70b-instruct', guardrails: true },
        voiceConfig: { provider: 'nvidia-riva', vapiEnabled: false, defaultLanguage: 'en' },
      },
    });

    await this.prisma.institution.create({
      data: {
        tenantId: tenant.id,
        legalName: dto.legalName,
        tradingName: dto.name,
        institutionType: dto.institutionType,
        jurisdictionCountry: dto.jurisdictionCountry || 'ZW',
        contactEmail: dto.contactEmail,
        approvedAt: new Date(),
        approvedByUserId: actorUserId,
      },
    });

    // Provision default Sandbox Core Banking integration
    await this.prisma.providerIntegration.create({
      data: {
        tenantId: tenant.id,
        providerCode: 'SANDBOX_CORE_BANK',
        providerName: 'LouiAI Stateful Sandbox Core Bank',
        providerCategory: 'CORE_BANKING',
        baseUrl: 'internal://sandbox-core-bank',
        authType: 'HMAC',
        encryptedCredentials: encryptSecret(JSON.stringify({ mode: 'sandbox', slug: tenant.slug }), tenant.id),
        isDefault: true,
        healthStatus: 'HEALTHY',
        lastHealthCheckAt: new Date(),
      },
    });

    // Provision default Institution Admin user if password provided
    if (dto.adminPassword) {
      const adminRole = await this.prisma.role.findUnique({ where: { code: 'INSTITUTION_ADMIN' } });
      const user = await this.prisma.user.create({
        data: {
          tenantId: tenant.id,
          email: dto.contactEmail.toLowerCase(),
          passwordHash: await hashPassword(dto.adminPassword),
          fullName: dto.adminFullName || `${dto.name} Admin`,
        },
      });
      if (adminRole) {
        await this.prisma.userRole.create({ data: { userId: user.id, roleId: adminRole.id } });
      }
    }

    // Attach subscription plan
    const plan = await this.prisma.subscriptionPlan.findUnique({
      where: { code: dto.planCode || 'STARTER' },
    });
    if (plan) {
      await this.prisma.subscription.create({
        data: {
          tenantId: tenant.id,
          planId: plan.id,
          billingCycle: 'MONTHLY',
          status: 'ACTIVE',
          currentPeriodStart: new Date(),
          currentPeriodEnd: new Date(Date.now() + 30 * 86400_000),
        },
      });
    }

    await this.audit.log({
      tenantId: tenant.id,
      actorUserId,
      actorType: 'USER',
      action: 'TENANT_CREATED',
      resourceType: 'Tenant',
      resourceId: tenant.id,
      details: { slug: tenant.slug, institutionType: dto.institutionType },
    });

    return this.prisma.tenant.findUnique({
      where: { id: tenant.id },
      include: { institution: true, providerIntegrations: true },
    });
  }

  async updateTenantStatus(tenantId: string, status: 'ACTIVE' | 'SUSPENDED' | 'REJECTED', actorUserId?: string) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) throw new NotFoundException('Tenant not found');
    const updated = await this.prisma.tenant.update({
      where: { id: tenantId },
      data: { status },
    });
    await this.audit.log({
      tenantId,
      actorUserId,
      actorType: 'USER',
      action: `TENANT_STATUS_${status}`,
      resourceType: 'Tenant',
      resourceId: tenantId,
    });
    return updated;
  }

  async getPlatformOverview() {
    const [
      tenantCount,
      activeTenants,
      totalPayments,
      successfulPayments,
      fraudAlertsCount,
      aiMessageCount,
      voiceSessionCount,
      invoices,
      failedIntegrations,
    ] = await Promise.all([
      this.prisma.tenant.count(),
      this.prisma.tenant.count({ where: { status: 'ACTIVE' } }),
      this.prisma.paymentIntent.count(),
      this.prisma.paymentIntent.findMany({ where: { status: 'SUCCESSFUL' }, select: { amount: true } }),
      this.prisma.fraudAlert.count(),
      this.prisma.aiMessage.count(),
      this.prisma.voiceSession.count(),
      this.prisma.invoice.findMany({ select: { totalAmount: true, status: true } }),
      this.prisma.providerIntegration.findMany({ where: { healthStatus: { not: 'HEALTHY' } } }),
    ]);

    const totalPaymentVolume = successfulPayments.reduce((acc, p) => acc + Number(p.amount), 0);
    const totalInvoicedRevenue = invoices.reduce((acc, i) => acc + Number(i.totalAmount), 0);

    return {
      tenantCount,
      activeTenants,
      totalPayments,
      successfulPaymentCount: successfulPayments.length,
      totalPaymentVolume: totalPaymentVolume.toFixed(2),
      fraudAlertsCount,
      aiMessageCount,
      voiceSessionCount,
      totalInvoicedRevenue: totalInvoicedRevenue.toFixed(2),
      failedIntegrations,
    };
  }

  async getInstitutionDashboard(tenantId: string) {
    const [tenant, integrations, apps, recentPayments, recentAlerts, usage] = await Promise.all([
      this.prisma.tenant.findUnique({
        where: { id: tenantId },
        include: {
          institution: true,
          subscriptions: { include: { plan: true }, take: 1, orderBy: { createdAt: 'desc' } },
          aiAgents: true,
        },
      }),
      this.prisma.providerIntegration.findMany({ where: { tenantId } }),
      this.prisma.apiApplication.findMany({
        where: { tenantId },
        include: { apiCredentials: { select: { id: true, keyPrefix: true, status: true, environment: true, createdAt: true } } },
      }),
      this.prisma.paymentIntent.findMany({ where: { tenantId }, orderBy: { createdAt: 'desc' }, take: 15 }),
      this.prisma.fraudAlert.findMany({ where: { tenantId }, orderBy: { createdAt: 'desc' }, take: 10 }),
      this.prisma.usageRecord.groupBy({
        by: ['metricType'],
        where: { tenantId },
        _sum: { quantity: true },
      }),
    ]);

    if (!tenant) throw new NotFoundException('Institution tenant not found');
    return {
      tenant,
      integrations: integrations.map(({ encryptedCredentials: _, ...rest }) => rest),
      apiApplications: apps,
      recentPayments,
      recentAlerts,
      usageSummary: usage.map((u) => ({ metricType: u.metricType, total: String(u._sum.quantity || '0') })),
    };
  }

  async updateInstitutionSettings(tenantId: string, dto: UpdateInstitutionSettingsDto, actorUserId?: string) {
    const updated = await this.prisma.tenant.update({
      where: { id: tenantId },
      data: {
        ...(dto.supportedCurrencies ? { supportedCurrencies: dto.supportedCurrencies } : {}),
        ...(dto.supportedLanguages ? { supportedLanguages: dto.supportedLanguages } : {}),
        ...(dto.paymentPermissions ? { paymentPermissions: dto.paymentPermissions } : {}),
        ...(dto.dailyTransactionLimit ? { dailyTransactionLimit: dto.dailyTransactionLimit } : {}),
        ...(dto.singleTransactionLimit ? { singleTransactionLimit: dto.singleTransactionLimit } : {}),
        ...(dto.aiConfig ? { aiConfig: dto.aiConfig as object } : {}),
        ...(dto.voiceConfig ? { voiceConfig: dto.voiceConfig as object } : {}),
      },
    });
    await this.audit.log({
      tenantId,
      actorUserId,
      actorType: 'USER',
      action: 'INSTITUTION_SETTINGS_UPDATED',
      resourceType: 'Tenant',
      resourceId: tenantId,
    });
    return updated;
  }

  async configureIntegration(tenantId: string, dto: ConfigureIntegrationDto, actorUserId?: string) {
    const encrypted = encryptSecret(JSON.stringify(dto.credentials || { configured: true }), tenantId);
    const integration = await this.prisma.providerIntegration.upsert({
      where: { tenantId_providerCode: { tenantId, providerCode: dto.providerCode } },
      update: {
        providerName: dto.providerName,
        providerCategory: dto.providerCategory,
        baseUrl: dto.baseUrl,
        authType: dto.authType || 'MTLS_OAUTH2',
        encryptedCredentials: encrypted,
        lastHealthCheckAt: new Date(),
      },
      create: {
        tenantId,
        providerCode: dto.providerCode,
        providerName: dto.providerName,
        providerCategory: dto.providerCategory,
        baseUrl: dto.baseUrl,
        authType: dto.authType || 'MTLS_OAUTH2',
        encryptedCredentials: encrypted,
        healthStatus: 'HEALTHY',
        lastHealthCheckAt: new Date(),
      },
    });
    await this.audit.log({
      tenantId,
      actorUserId,
      actorType: 'USER',
      action: 'BANKING_INTEGRATION_CONFIGURED',
      resourceType: 'ProviderIntegration',
      resourceId: integration.id,
      details: { providerCode: dto.providerCode, baseUrl: dto.baseUrl },
    });
    const { encryptedCredentials: _, ...safe } = integration;
    return safe;
  }
}

@ApiTags('Platform Administration')
@ApiBearerAuth()
@PlatformOnly()
@Controller('api/v1/admin')
export class AdminController {
  constructor(
    private readonly tenantService: TenantService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('overview')
  @ApiOperation({ summary: 'Platform-wide telemetry, revenue, AI, voice, and tenant health summary' })
  overview() {
    return this.tenantService.getPlatformOverview();
  }

  @Get('tenants')
  @ApiOperation({ summary: 'List all onboarded financial institution tenants' })
  listTenants() {
    return this.tenantService.listAllTenants();
  }

  @Post('tenants')
  @ApiOperation({ summary: 'Create and onboard a new financial institution tenant' })
  createTenant(@Body() dto: CreateTenantDto, @Req() req: any) {
    const ctx = req.louiaiContext as RequestContext;
    return this.tenantService.createTenant(dto, ctx.userId);
  }

  @Post('tenants/:id/approve')
  approveTenant(@Param('id') id: string, @Req() req: any) {
    return this.tenantService.updateTenantStatus(id, 'ACTIVE', req.louiaiContext.userId);
  }

  @Post('tenants/:id/suspend')
  suspendTenant(@Param('id') id: string, @Req() req: any) {
    return this.tenantService.updateTenantStatus(id, 'SUSPENDED', req.louiaiContext.userId);
  }

  @Post('tenants/:id/reactivate')
  reactivateTenant(@Param('id') id: string, @Req() req: any) {
    return this.tenantService.updateTenantStatus(id, 'ACTIVE', req.louiaiContext.userId);
  }

  @Patch('plans/:code')
  @ApiOperation({ summary: 'Update subscription plan pricing without code changes' })
  updatePlan(@Param('code') code: string, @Body() dto: UpdatePlanPricingDto) {
    return this.prisma.subscriptionPlan.update({
      where: { code },
      data: dto,
    });
  }

  @Get('audit-logs')
  auditLogs() {
    return this.prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
  }

  @Get('fraud-alerts')
  fraudAlerts() {
    return this.prisma.fraudAlert.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
  }
}

@ApiTags('Institution Administration')
@ApiBearerAuth()
@Controller('api/v1/institution')
export class InstitutionController {
  constructor(
    private readonly tenantService: TenantService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('dashboard')
  @RequirePermissions('institution:manage')
  @ApiOperation({ summary: 'Isolated financial institution dashboard data' })
  dashboard(@Req() req: any) {
    return this.tenantService.getInstitutionDashboard(req.louiaiContext.tenantId);
  }

  @Patch('settings')
  @RequirePermissions('institution:manage')
  @ApiOperation({ summary: 'Update institution currencies, languages, limits, AI & voice configuration' })
  updateSettings(@Body() dto: UpdateInstitutionSettingsDto, @Req() req: any) {
    return this.tenantService.updateInstitutionSettings(
      req.louiaiContext.tenantId,
      dto,
      req.louiaiContext.userId,
    );
  }

  @Post('integrations')
  @RequirePermissions('institution:manage')
  @ApiOperation({ summary: 'Configure or update institution banking integration adapter' })
  configureIntegration(@Body() dto: ConfigureIntegrationDto, @Req() req: any) {
    return this.tenantService.configureIntegration(
      req.louiaiContext.tenantId,
      dto,
      req.louiaiContext.userId,
    );
  }

  @Get('audit-logs')
  @RequirePermissions('institution:manage')
  tenantAuditLogs(@Req() req: any) {
    return this.prisma.auditLog.findMany({
      where: { tenantId: req.louiaiContext.tenantId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }
}

@Module({
  controllers: [AdminController, InstitutionController],
  providers: [TenantService],
  exports: [TenantService],
})
export class TenantsModule {}

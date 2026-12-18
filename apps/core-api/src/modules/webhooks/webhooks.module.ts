import crypto from 'crypto';
import { Body, Controller, Get, Injectable, Module, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsArray, IsOptional, IsString, IsUrl } from 'class-validator';
import { decryptSecret, encryptSecret, signHmacPayload } from '@louiai/security';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { RequirePermissions } from '../../common/auth.guard';

class CreateWebhookDto {
  @IsUrl({ require_tld: false })
  url!: string;

  @IsOptional()
  @IsArray()
  events?: string[];
}

@Injectable()
export class WebhooksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async register(tenantId: string, dto: CreateWebhookDto, actorUserId?: string) {
    const rawSecret = `whsec_${crypto.randomBytes(24).toString('hex')}`;
    const webhook = await this.prisma.webhook.create({
      data: {
        tenantId,
        url: dto.url,
        events: dto.events || ['payment.successful', 'payment.failed', 'fraud.alert'],
        encryptedSecret: encryptSecret(rawSecret, tenantId),
      },
    });
    await this.audit.log({
      tenantId,
      actorUserId,
      actorType: 'USER',
      action: 'WEBHOOK_REGISTERED',
      resourceType: 'Webhook',
      resourceId: webhook.id,
      details: { url: dto.url, events: webhook.events },
    });
    return {
      id: webhook.id,
      url: webhook.url,
      events: webhook.events,
      signingSecret: rawSecret, // Displayed once for institution verification
    };
  }

  async dispatchEvent(tenantId: string, eventType: string, payload: Record<string, unknown>) {
    const webhooks = await this.prisma.webhook.findMany({
      where: { tenantId, isActive: true },
    });
    const matching = webhooks.filter((w) => w.events.includes(eventType) || w.events.includes('*'));
    const deliveries = [];

    for (const wh of matching) {
      const secret = decryptSecret(wh.encryptedSecret, tenantId);
      const eventId = `evt_${crypto.randomUUID()}`;
      const bodyObj = { id: eventId, eventType, tenantId, timestamp: new Date().toISOString(), data: payload };
      const bodyStr = JSON.stringify(bodyObj);
      const signed = signHmacPayload(secret, bodyStr);

      let httpStatus: number | null = null;
      let status: 'DELIVERED' | 'FAILED' = 'FAILED';
      let responseBody = '';

      try {
        const res = await fetch(wh.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-LouiAI-Event': eventType,
            'X-LouiAI-Timestamp': String(signed.timestamp),
            'X-LouiAI-Nonce': signed.nonce,
            'X-LouiAI-Signature': signed.signature,
          },
          body: bodyStr,
          signal: AbortSignal.timeout(4000),
        });
        httpStatus = res.status;
        responseBody = (await res.text()).slice(0, 500);
        status = res.ok ? 'DELIVERED' : 'FAILED';
      } catch (err) {
        responseBody = err instanceof Error ? err.message : 'Delivery network failure';
        status = 'FAILED';
      }

      const delivery = await this.prisma.webhookDelivery.create({
        data: {
          tenantId,
          webhookId: wh.id,
          eventType,
          eventId,
          payload: bodyObj as object,
          signature: signed.signature,
          httpStatus,
          status,
          responseBody,
          deliveredAt: status === 'DELIVERED' ? new Date() : null,
          nextRetryAt: status === 'FAILED' ? new Date(Date.now() + 60_000) : null,
        },
      });
      deliveries.push(delivery);
    }

    return deliveries;
  }

  async listWebhooks(tenantId: string) {
    const rows = await this.prisma.webhook.findMany({
      where: { tenantId },
      include: { deliveries: { orderBy: { createdAt: 'desc' }, take: 10 } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(({ encryptedSecret: _, ...safe }) => safe);
  }

  async testWebhook(tenantId: string, webhookId: string) {
    const wh = await this.prisma.webhook.findFirst({ where: { id: webhookId, tenantId } });
    if (!wh) throw new NotFoundException('Webhook not found');
    return this.dispatchEvent(tenantId, wh.events[0] || 'payment.successful', {
      test: true,
      message: 'LouiAI webhook verification ping',
    });
  }
}

@ApiTags('Webhooks API')
@ApiBearerAuth()
@Controller('api/v1/webhooks')
export class WebhooksController {
  constructor(private readonly service: WebhooksService) {}

  @Get()
  @RequirePermissions('institution:manage')
  list(@Req() req: any) {
    return this.service.listWebhooks(req.louiaiContext.tenantId);
  }

  @Post()
  @RequirePermissions('institution:manage')
  @ApiOperation({ summary: 'Register HMAC-SHA256 signed webhook endpoint' })
  create(@Req() req: any, @Body() dto: CreateWebhookDto) {
    return this.service.register(req.louiaiContext.tenantId, dto, req.louiaiContext.userId);
  }

  @Post(':id/test')
  @RequirePermissions('institution:manage')
  test(@Req() req: any, @Param('id') id: string) {
    return this.service.testWebhook(req.louiaiContext.tenantId, id);
  }
}

@Module({
  controllers: [WebhooksController],
  providers: [WebhooksService],
  exports: [WebhooksService],
})
export class WebhooksModule {}

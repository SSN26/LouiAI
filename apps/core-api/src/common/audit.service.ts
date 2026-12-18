import { Injectable } from '@nestjs/common';
import { redactSensitiveData } from '@louiai/security';
import { PrismaService } from './prisma.service';

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(params: {
    tenantId?: string | null;
    actorUserId?: string;
    actorType: 'USER' | 'API_KEY' | 'OAUTH_CLIENT' | 'SYSTEM';
    action: string;
    resourceType: string;
    resourceId: string;
    correlationId?: string;
    ipAddress?: string;
    outcome?: 'SUCCESS' | 'DENIED' | 'FAILURE';
    details?: Record<string, unknown>;
  }) {
    const safeDetails = redactSensitiveData(params.details || {});
    try {
      return await this.prisma.auditLog.create({
        data: {
          tenantId: params.tenantId ?? null,
          actorUserId: params.actorUserId,
          actorType: params.actorType,
          action: params.action,
          resourceType: params.resourceType,
          resourceId: params.resourceId,
          correlationId: params.correlationId,
          ipAddress: params.ipAddress,
          outcome: params.outcome || 'SUCCESS',
          details: safeDetails as object,
        },
      });
    } catch (err) {
      // Structured redacted fallback log if DB audit write fails
      console.error(
        JSON.stringify({
          level: 'error',
          event: 'audit_write_failed',
          action: params.action,
          details: safeDetails,
          error: err instanceof Error ? err.message : 'unknown',
        }),
      );
      return null;
    }
  }
}

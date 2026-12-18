import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import * as client from 'prom-client';
import { redactSensitiveData } from '@louiai/security';
import { PrismaService } from './prisma.service';
import { RequestContext } from '@louiai/shared-types';

const registry = new client.Registry();
if (process.env.NODE_ENV !== 'test' && !process.argv.some((a) => a.includes('test'))) {
  client.collectDefaultMetrics({ register: registry });
}

export const httpRequestsTotal = new client.Counter({
  name: 'louiai_http_requests_total',
  help: 'Total HTTP requests handled by LouiAI Core API',
  labelNames: ['method', 'path', 'status', 'tenant_id'],
  registers: [registry],
});

export const httpRequestDurationMs = new client.Histogram({
  name: 'louiai_http_request_duration_ms',
  help: 'HTTP request latency in milliseconds',
  labelNames: ['method', 'path', 'status'],
  buckets: [5, 15, 50, 100, 250, 500, 1000, 3000],
  registers: [registry],
});

export const paymentExecutionsTotal = new client.Counter({
  name: 'louiai_payment_executions_total',
  help: 'Total payment executions by status and rail',
  labelNames: ['status', 'rail'],
  registers: [registry],
});

export const aiInferencesTotal = new client.Counter({
  name: 'louiai_ai_inferences_total',
  help: 'Total AI banking agent inferences',
  labelNames: ['mode', 'intent'],
  registers: [registry],
});

export const voiceInteractionsTotal = new client.Counter({
  name: 'louiai_voice_interactions_total',
  help: 'Total voice banking interactions',
  labelNames: ['provider', 'language'],
  registers: [registry],
});

export function getPrometheusRegistry() {
  return registry;
}

@Injectable()
export class ObservabilityInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }
    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    const start = Date.now();
    const correlationId = (req.headers['x-correlation-id'] as string) || `corr_${Date.now().toString(36)}`;
    res.setHeader('X-Correlation-Id', correlationId);

    return next.handle().pipe(
      tap({
        next: () => this.record(req, res.statusCode, start, correlationId),
        error: (err) => this.record(req, err?.status || 500, start, correlationId),
      }),
    );
  }

  private record(req: any, statusCode: number, start: number, correlationId: string) {
    const durationMs = Date.now() - start;
    const ctx = req.louiaiContext as RequestContext | undefined;
    const tenantId = ctx?.tenantId || 'anonymous';
    const routePath = req.route?.path || req.path || 'unknown';

    httpRequestsTotal.inc({
      method: req.method,
      path: routePath,
      status: String(statusCode),
      tenant_id: tenantId,
    });
    httpRequestDurationMs.observe({ method: req.method, path: routePath, status: String(statusCode) }, durationMs);

    if (process.env.NODE_ENV !== 'test') {
      const safeLog = redactSensitiveData({
        ts: new Date().toISOString(),
        correlationId,
        method: req.method,
        path: req.originalUrl,
        statusCode,
        durationMs,
        tenantId,
      });
      console.log(JSON.stringify(safeLog));
    }

    // Usage metering for tenant-scoped API calls
    if (ctx?.tenantId && ctx.tenantId !== 'PLATFORM' && req.originalUrl?.startsWith('/api/v1/')) {
      this.prisma.usageRecord
        .create({
          data: {
            tenantId: ctx.tenantId,
            metricType: 'API_CALL',
            quantity: '1.0000',
            unit: 'CALL',
            endpoint: `${req.method} ${routePath}`,
          },
        })
        .catch(() => undefined);
    }
  }
}

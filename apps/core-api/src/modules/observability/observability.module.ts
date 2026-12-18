import { Controller, Get, Header, Module } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/auth.guard';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { getPrometheusRegistry } from '../../common/observability.interceptor';
import { AiModule, AiService } from '../ai/ai.module';
import { VoiceModule, VoiceService } from '../voice/voice.module';

@ApiTags('Health & Observability')
@Controller()
export class ObservabilityController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly aiService: AiService,
    private readonly voiceService: VoiceService,
  ) {}

  @Public()
  @Get('health')
  @ApiOperation({ summary: 'System health, readiness, PostgreSQL, Redis, NVIDIA NIM & Riva checks' })
  async health() {
    const [dbHealthy, redisStatus, aiStatus, voiceStatus] = await Promise.all([
      this.prisma.isHealthy(),
      this.redis.isHealthy(),
      this.aiService.healthCheck(),
      this.voiceService.health(),
    ]);

    return {
      service: 'louiai-core-api',
      status: dbHealthy && redisStatus.healthy ? 'UP' : 'DEGRADED',
      timestamp: new Date().toISOString(),
      dependencies: {
        postgresql: { healthy: dbHealthy },
        redis: redisStatus,
        ai: aiStatus,
        voice: voiceStatus.primary,
      },
    };
  }

  @Public()
  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  @ApiOperation({ summary: 'Prometheus metrics endpoint' })
  async metrics() {
    return getPrometheusRegistry().metrics();
  }
}

@Module({
  imports: [AiModule, VoiceModule],
  controllers: [ObservabilityController],
})
export class ObservabilityModule {}

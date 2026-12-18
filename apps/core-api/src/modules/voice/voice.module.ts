import { Body, Controller, Get, Injectable, Module, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OnGatewayConnection, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { IsOptional, IsString } from 'class-validator';
import {
  detectVoiceActivityPcm16,
  NvidiaRivaVoiceProvider,
  OptionalVapiVoiceProvider,
  VOICE_LANGUAGE_PACKS,
} from '@louiai/voice-providers';
import { PrismaService } from '../../common/prisma.service';
import { Public, RequirePermissions } from '../../common/auth.guard';
import { voiceInteractionsTotal } from '../../common/observability.interceptor';
import { AiModule, AiService } from '../ai/ai.module';

class StartVoiceSessionDto {
  @IsString()
  customerId!: string;

  @IsOptional()
  @IsString()
  language?: string;

  @IsOptional()
  @IsString()
  provider?: 'nvidia-riva' | 'vapi-optional';
}

class VoiceInteractDto {
  @IsString()
  customerId!: string;

  @IsOptional()
  @IsString()
  voiceSessionId?: string;

  @IsOptional()
  @IsString()
  aiSessionId?: string;

  @IsOptional()
  @IsString()
  audioBase64?: string;

  @IsOptional()
  @IsString()
  sandboxTranscript?: string;

  @IsOptional()
  @IsString()
  languageHint?: string;

  @IsOptional()
  @IsString()
  provider?: 'nvidia-riva' | 'vapi-optional';
}

@Injectable()
export class VoiceService {
  private readonly riva = new NvidiaRivaVoiceProvider();
  private readonly vapi = new OptionalVapiVoiceProvider();

  constructor(
    private readonly prisma: PrismaService,
    private readonly aiService: AiService,
  ) {}

  private pickProvider(requested?: string) {
    if (requested === 'vapi-optional' && this.vapi.isConfigured) {
      return this.vapi;
    }
    return this.riva;
  }

  getLanguages() {
    return Object.values(VOICE_LANGUAGE_PACKS);
  }

  async health() {
    return {
      primary: await this.riva.healthCheck(),
      optionalVapi: await this.vapi.healthCheck(),
      languages: this.getLanguages(),
    };
  }

  async startSession(tenantId: string, dto: StartVoiceSessionDto) {
    const provider = this.pickProvider(dto.provider);
    return this.prisma.voiceSession.create({
      data: {
        tenantId,
        customerId: dto.customerId,
        provider: provider.providerName,
        language: dto.language || 'en',
        status: 'ACTIVE',
      },
    });
  }

  async interact(tenantId: string, dto: VoiceInteractDto, actorUserId?: string) {
    const provider = this.pickProvider(dto.provider);
    const stt = await provider.transcribe({
      audioBase64: dto.audioBase64,
      languageHint: dto.languageHint,
      sandboxTranscript: dto.sandboxTranscript,
    });

    const voiceAuthSignal = await provider.evaluateVoiceAuthSignal(dto.audioBase64);
    const vad = dto.audioBase64
      ? detectVoiceActivityPcm16(Buffer.from(dto.audioBase64, 'base64'))
      : { speechDetected: Boolean(dto.sandboxTranscript), rmsEnergy: 0 };

    const aiRes = await this.aiService.chat(
      tenantId,
      {
        customerId: dto.customerId,
        sessionId: dto.aiSessionId,
        message: stt.transcript || 'Hello',
        language: stt.detectedLanguage,
        channel: 'VOICE',
      },
      actorUserId,
    );

    const tts = await provider.synthesize({
      text: aiRes.reply,
      language: aiRes.analysis.detectedLanguage,
    });

    const durationSec = Math.max(1, Math.ceil(tts.durationMs / 1000));
    voiceInteractionsTotal.inc({ provider: provider.providerName, language: aiRes.analysis.detectedLanguage });

    await this.prisma.usageRecord.create({
      data: {
        tenantId,
        metricType: 'VOICE_SECOND',
        quantity: `${durationSec}.0000`,
        unit: 'SECOND',
        endpoint: '/api/v1/voice/interact',
      },
    });

    if (dto.voiceSessionId) {
      await this.prisma.voiceSession.updateMany({
        where: { id: dto.voiceSessionId, tenantId },
        data: {
          aiSessionId: aiRes.sessionId,
          language: aiRes.analysis.detectedLanguage,
          durationSeconds: { increment: durationSec },
          voiceAuthSignal: voiceAuthSignal.speakerVerifiedSignal ? 'SIGNAL_MATCH_STEPUP_REQUIRED' : 'UNVERIFIED',
          transcriptSummary: stt.transcript.slice(0, 200),
        },
      });
    }

    return {
      provider: provider.providerName,
      vad,
      stt,
      voiceAuthSignal,
      ai: aiRes,
      tts,
    };
  }
}

@WebSocketGateway({ path: '/ws/voice' })
export class VoiceGateway implements OnGatewayConnection {
  @WebSocketServer()
  server: any;

  handleConnection(client: any) {
    client.send(
      JSON.stringify({
        event: 'voice.ready',
        provider: 'nvidia-riva',
        message: 'Connected to LouiAI real-time voice streaming gateway',
      }),
    );
  }

  @SubscribeMessage('audio.chunk')
  handleAudioChunk(client: any, payload: { audioBase64?: string }) {
    const vad = payload?.audioBase64
      ? detectVoiceActivityPcm16(Buffer.from(payload.audioBase64, 'base64'))
      : { speechDetected: false, rmsEnergy: 0 };
    client.send(JSON.stringify({ event: 'voice.vad', ...vad }));
  }

  @SubscribeMessage('session.interrupt')
  handleInterrupt(client: any) {
    client.send(JSON.stringify({ event: 'voice.interrupted', recovered: true }));
  }
}

@ApiTags('Multilingual Voice Banking (NVIDIA Riva / Optional Vapi)')
@Controller('api/v1/voice')
export class VoiceController {
  constructor(private readonly voiceService: VoiceService) {}

  @Public()
  @Get('languages')
  @ApiOperation({ summary: 'List supported voice languages and acoustic model readiness status' })
  languages() {
    return this.voiceService.getLanguages();
  }

  @Public()
  @Get('health')
  health() {
    return this.voiceService.health();
  }

  @ApiBearerAuth()
  @Post('session')
  @RequirePermissions('voice:stream')
  startSession(@Req() req: any, @Body() dto: StartVoiceSessionDto) {
    return this.voiceService.startSession(req.louiaiContext.tenantId, dto);
  }

  @ApiBearerAuth()
  @Post('interact')
  @RequirePermissions('voice:stream')
  @ApiOperation({ summary: 'Process voice audio/transcript via Riva STT -> AI Banking Agent -> Riva TTS' })
  interact(@Req() req: any, @Body() dto: VoiceInteractDto) {
    return this.voiceService.interact(req.louiaiContext.tenantId, dto, req.louiaiContext.userId);
  }
}

@Module({
  imports: [AiModule],
  controllers: [VoiceController],
  providers: [VoiceService, VoiceGateway],
  exports: [VoiceService],
})
export class VoiceModule {}

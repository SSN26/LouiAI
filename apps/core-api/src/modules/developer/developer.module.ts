import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString } from 'class-validator';
import {
  generateApiKey,
  generateOAuthClientCredentials,
  hashPassword,
} from '@louiai/security';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { Public, RequirePermissions } from '../../common/auth.guard';

class RegisterDeveloperDto {
  @IsEmail()
  email!: string;

  @IsString()
  password!: string;

  @IsString()
  fullName!: string;

  @IsString()
  organizationName!: string;

  @IsString()
  tenantSlug!: string;
}

class CreateApiAppDto {
  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  environment?: 'SANDBOX' | 'PRODUCTION';
}

@Injectable()
export class DeveloperService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async registerDeveloper(dto: RegisterDeveloperDto) {
    const tenant = await this.prisma.tenant.findUnique({ where: { slug: dto.tenantSlug } });
    if (!tenant) {
      throw new BadRequestException(`Institution tenant '${dto.tenantSlug}' not found`);
    }

    const existing = await this.prisma.user.findUnique({
      where: { tenantId_email: { tenantId: tenant.id, email: dto.email.toLowerCase() } },
    });
    if (existing) throw new BadRequestException('Developer email already registered for this institution');

    const role = await this.prisma.role.findUnique({ where: { code: 'INSTITUTION_DEVELOPER' } });
    const user = await this.prisma.user.create({
      data: {
        tenantId: tenant.id,
        email: dto.email.toLowerCase(),
        passwordHash: await hashPassword(dto.password),
        fullName: dto.fullName,
      },
    });
    if (role) {
      await this.prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
    }

    const developerAccount = await this.prisma.developerAccount.create({
      data: {
        tenantId: tenant.id,
        userId: user.id,
        organizationName: dto.organizationName,
        tier: 'SANDBOX',
      },
    });

    await this.audit.log({
      tenantId: tenant.id,
      actorUserId: user.id,
      actorType: 'USER',
      action: 'DEVELOPER_REGISTERED',
      resourceType: 'DeveloperAccount',
      resourceId: developerAccount.id,
    });

    return {
      developerId: developerAccount.id,
      userId: user.id,
      tenantId: tenant.id,
      organizationName: developerAccount.organizationName,
      tier: developerAccount.tier,
    };
  }

  async listApps(tenantId: string) {
    return this.prisma.apiApplication.findMany({
      where: { tenantId },
      include: {
        apiCredentials: {
          select: { id: true, keyPrefix: true, environment: true, status: true, lastUsedAt: true, createdAt: true },
        },
        oauthClients: {
          select: { id: true, clientId: true, environment: true, scopes: true, isActive: true, createdAt: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createApp(tenantId: string, userId: string | undefined, dto: CreateApiAppDto) {
    let devAccount = await this.prisma.developerAccount.findFirst({ where: { tenantId } });
    if (!devAccount && userId) {
      devAccount = await this.prisma.developerAccount.create({
        data: { tenantId, userId, organizationName: 'Institution Engineering', tier: dto.environment || 'SANDBOX' },
      });
    }
    if (!devAccount) throw new BadRequestException('No developer account found for this tenant');

    const app = await this.prisma.apiApplication.create({
      data: {
        tenantId,
        developerAccountId: devAccount.id,
        name: dto.name,
        description: dto.description,
        environment: dto.environment || 'SANDBOX',
      },
    });

    await this.audit.log({
      tenantId,
      actorUserId: userId,
      actorType: 'USER',
      action: 'API_APPLICATION_CREATED',
      resourceType: 'ApiApplication',
      resourceId: app.id,
    });

    return app;
  }

  async generateApiKey(tenantId: string, appId: string, actorUserId?: string) {
    const app = await this.prisma.apiApplication.findFirst({ where: { id: appId, tenantId } });
    if (!app) throw new NotFoundException('API application not found in tenant');

    const env = app.environment === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX';
    const key = generateApiKey(env);
    const cred = await this.prisma.apiCredential.create({
      data: {
        tenantId,
        apiApplicationId: app.id,
        keyPrefix: key.keyPrefix,
        keyHash: key.keyHash,
        environment: env,
      },
    });

    await this.audit.log({
      tenantId,
      actorUserId,
      actorType: 'USER',
      action: 'API_KEY_GENERATED',
      resourceType: 'ApiCredential',
      resourceId: cred.id,
      details: { keyPrefix: key.keyPrefix, environment: env },
    });

    return {
      credentialId: cred.id,
      keyPrefix: cred.keyPrefix,
      rawApiKey: key.rawKey, // Shown once!
      environment: cred.environment,
      warning: 'Store this API key securely now. It will never be displayed again.',
    };
  }

  async revokeApiKey(tenantId: string, credentialId: string, actorUserId?: string) {
    const cred = await this.prisma.apiCredential.findFirst({ where: { id: credentialId, tenantId } });
    if (!cred) throw new NotFoundException('API credential not found in tenant');

    const updated = await this.prisma.apiCredential.update({
      where: { id: cred.id },
      data: { status: 'REVOKED', revokedAt: new Date() },
    });

    await this.audit.log({
      tenantId,
      actorUserId,
      actorType: 'USER',
      action: 'API_KEY_REVOKED',
      resourceType: 'ApiCredential',
      resourceId: cred.id,
    });

    return { id: updated.id, status: updated.status, revokedAt: updated.revokedAt };
  }

  async createOAuthClient(tenantId: string, appId: string, actorUserId?: string) {
    const app = await this.prisma.apiApplication.findFirst({ where: { id: appId, tenantId } });
    if (!app) throw new NotFoundException('API application not found in tenant');

    const creds = generateOAuthClientCredentials();
    const oauth = await this.prisma.oAuthClient.create({
      data: {
        tenantId,
        apiApplicationId: app.id,
        clientId: creds.clientId,
        clientSecretHash: creds.clientSecretHash,
        environment: app.environment,
        scopes: app.allowedScopes,
      },
    });

    await this.audit.log({
      tenantId,
      actorUserId,
      actorType: 'USER',
      action: 'OAUTH_CLIENT_CREATED',
      resourceType: 'OAuthClient',
      resourceId: oauth.id,
    });

    return {
      id: oauth.id,
      clientId: creds.clientId,
      clientSecret: creds.clientSecret, // Shown once
      scopes: oauth.scopes,
      environment: oauth.environment,
    };
  }
}

@ApiTags('Developer Portal')
@Controller('api/v1/developer')
export class DeveloperController {
  constructor(
    private readonly devService: DeveloperService,
    private readonly prisma: PrismaService,
  ) {}

  @Public()
  @Post('register')
  @ApiOperation({ summary: 'Register a new developer account under an institution tenant' })
  register(@Body() dto: RegisterDeveloperDto) {
    return this.devService.registerDeveloper(dto);
  }

  @ApiBearerAuth()
  @Get('apps')
  @RequirePermissions('developer:manage')
  listApps(@Req() req: any) {
    return this.devService.listApps(req.louiaiContext.tenantId);
  }

  @ApiBearerAuth()
  @Post('apps')
  @RequirePermissions('developer:manage')
  createApp(@Body() dto: CreateApiAppDto, @Req() req: any) {
    return this.devService.createApp(req.louiaiContext.tenantId, req.louiaiContext.userId, dto);
  }

  @ApiBearerAuth()
  @Post('apps/:id/keys')
  @RequirePermissions('developer:manage')
  generateKey(@Param('id') id: string, @Req() req: any) {
    return this.devService.generateApiKey(req.louiaiContext.tenantId, id, req.louiaiContext.userId);
  }

  @ApiBearerAuth()
  @Post('keys/:id/revoke')
  @RequirePermissions('developer:manage')
  revokeKey(@Param('id') id: string, @Req() req: any) {
    return this.devService.revokeApiKey(req.louiaiContext.tenantId, id, req.louiaiContext.userId);
  }

  @ApiBearerAuth()
  @Post('apps/:id/oauth-clients')
  @RequirePermissions('developer:manage')
  createOAuth(@Param('id') id: string, @Req() req: any) {
    return this.devService.createOAuthClient(req.louiaiContext.tenantId, id, req.louiaiContext.userId);
  }

  @ApiBearerAuth()
  @Get('logs')
  @RequirePermissions('developer:manage')
  logs(@Req() req: any) {
    return this.prisma.auditLog.findMany({
      where: { tenantId: req.louiaiContext.tenantId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  @Public()
  @Get('sdks')
  sdks() {
    return {
      packages: [
        { language: 'TypeScript / JavaScript', packageName: '@louiai/sdk', install: 'npm install @louiai/sdk', path: 'packages/sdk/src/index.ts' },
        { language: 'Python', packageName: 'louiai-sdk', install: 'pip install louiai-sdk', path: 'packages/sdk/python/louiai_sdk/client.py' },
        { language: 'Java', packageName: 'io.louiai:louiai-sdk', install: 'mvn dependency:get -Dartifact=io.louiai:louiai-sdk:1.0.0', path: 'packages/sdk/java/src/main/java/io/louiai/sdk/LouiAIClient.java' },
      ],
    };
  }
}

@Module({
  controllers: [DeveloperController],
  providers: [DeveloperService],
  exports: [DeveloperService],
})
export class DeveloperModule {}

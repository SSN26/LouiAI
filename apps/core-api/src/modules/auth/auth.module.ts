import {
  Body,
  Controller,
  Get,
  HttpCode,
  Injectable,
  Module,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString } from 'class-validator';
import {
  generateRefreshToken,
  sha256Hex,
  signAccessToken,
  verifyPassword,
} from '@louiai/security';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { Public } from '../../common/auth.guard';

class LoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  password!: string;

  @IsOptional()
  @IsString()
  tenantSlug?: string;
}

class RefreshDto {
  @IsString()
  refreshToken!: string;
}

class OAuthTokenDto {
  @IsString()
  grant_type!: string;

  @IsOptional()
  @IsString()
  client_id?: string;

  @IsOptional()
  @IsString()
  client_secret?: string;

  @IsOptional()
  @IsString()
  scope?: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async login(dto: LoginDto, ipAddress?: string, userAgent?: string) {
    let tenantIdFilter: string | null | undefined = undefined;
    if (dto.tenantSlug) {
      const t = await this.prisma.tenant.findUnique({ where: { slug: dto.tenantSlug } });
      if (!t) throw new UnauthorizedException('Invalid credentials');
      tenantIdFilter = t.id;
    }

    const user = await this.prisma.user.findFirst({
      where: {
        email: dto.email.toLowerCase().trim(),
        ...(tenantIdFilter !== undefined ? { tenantId: tenantIdFilter } : {}),
      },
      include: {
        tenant: true,
        userRoles: {
          include: {
            role: { include: { rolePermissions: { include: { permission: true } } } },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const valid = await verifyPassword(dto.password, user.passwordHash);
    if (!valid) {
      await this.audit.log({
        tenantId: user.tenantId,
        actorUserId: user.id,
        actorType: 'USER',
        action: 'AUTH_LOGIN_FAILED',
        resourceType: 'User',
        resourceId: user.id,
        ipAddress,
        outcome: 'DENIED',
      });
      throw new UnauthorizedException('Invalid credentials');
    }

    if (user.tenant && user.tenant.status === 'SUSPENDED') {
      throw new UnauthorizedException('Institution tenant is suspended');
    }

    const roles = user.userRoles.map((ur) => ur.role.code);
    const permissions = Array.from(
      new Set(user.userRoles.flatMap((ur) => ur.role.rolePermissions.map((rp) => rp.permission.code))),
    );

    const accessToken = signAccessToken({
      sub: user.id,
      tenantId: user.tenantId,
      email: user.email,
      roles,
      permissions,
      isPlatformAdmin: user.isPlatformAdmin,
      environment: (user.tenant?.environment as 'SANDBOX' | 'PRODUCTION') || 'SANDBOX',
      tokenType: 'access',
    });

    const rt = generateRefreshToken();
    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenFamily: rt.family,
        tokenHash: rt.hash,
        ipAddress,
        userAgent,
        expiresAt: new Date(Date.now() + Number(process.env.JWT_REFRESH_TTL_SECONDS || 604800) * 1000),
      },
    });

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    await this.audit.log({
      tenantId: user.tenantId,
      actorUserId: user.id,
      actorType: 'USER',
      action: 'AUTH_LOGIN_SUCCESS',
      resourceType: 'User',
      resourceId: user.id,
      ipAddress,
    });

    return {
      accessToken,
      refreshToken: rt.raw,
      tokenType: 'Bearer',
      expiresIn: Number(process.env.JWT_ACCESS_TTL_SECONDS || 900),
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        tenantId: user.tenantId,
        tenantSlug: user.tenant?.slug || null,
        isPlatformAdmin: user.isPlatformAdmin,
        roles,
        permissions,
      },
    };
  }

  /**
   * Refresh token rotation with automatic token-family revocation upon reuse detection.
   */
  async rotateRefreshToken(rawToken: string, ipAddress?: string, userAgent?: string) {
    const tokenHash = sha256Hex(rawToken);
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: {
        user: {
          include: {
            tenant: true,
            userRoles: { include: { role: { include: { rolePermissions: { include: { permission: true } } } } } },
          },
        },
      },
    });

    if (!existing || new Date(existing.expiresAt) < new Date()) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    if (existing.revokedAt) {
      // Reuse detected! Revoke entire token family immediately.
      await this.prisma.refreshToken.updateMany({
        where: { tokenFamily: existing.tokenFamily, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.log({
        tenantId: existing.user.tenantId,
        actorUserId: existing.userId,
        actorType: 'USER',
        action: 'REFRESH_TOKEN_REUSE_DETECTED',
        resourceType: 'RefreshToken',
        resourceId: existing.tokenFamily,
        ipAddress,
        outcome: 'DENIED',
      });
      throw new UnauthorizedException('Refresh token reuse detected; session family revoked');
    }

    const nextRt = generateRefreshToken();
    const createdNext = await this.prisma.refreshToken.create({
      data: {
        userId: existing.userId,
        tokenFamily: existing.tokenFamily,
        tokenHash: nextRt.hash,
        ipAddress,
        userAgent,
        expiresAt: new Date(Date.now() + Number(process.env.JWT_REFRESH_TTL_SECONDS || 604800) * 1000),
      },
    });

    await this.prisma.refreshToken.update({
      where: { id: existing.id },
      data: { revokedAt: new Date(), replacedByTokenId: createdNext.id },
    });

    const roles = existing.user.userRoles.map((ur) => ur.role.code);
    const permissions = Array.from(
      new Set(existing.user.userRoles.flatMap((ur) => ur.role.rolePermissions.map((rp) => rp.permission.code))),
    );

    const accessToken = signAccessToken({
      sub: existing.user.id,
      tenantId: existing.user.tenantId,
      email: existing.user.email,
      roles,
      permissions,
      isPlatformAdmin: existing.user.isPlatformAdmin,
      environment: (existing.user.tenant?.environment as 'SANDBOX' | 'PRODUCTION') || 'SANDBOX',
      tokenType: 'access',
    });

    return {
      accessToken,
      refreshToken: nextRt.raw,
      tokenType: 'Bearer',
      expiresIn: Number(process.env.JWT_ACCESS_TTL_SECONDS || 900),
    };
  }

  async issueOAuthClientToken(dto: OAuthTokenDto, ipAddress?: string) {
    if (dto.grant_type !== 'client_credentials') {
      throw new UnauthorizedException('Unsupported grant_type; use client_credentials');
    }
    if (!dto.client_id || !dto.client_secret) {
      throw new UnauthorizedException('client_id and client_secret are required');
    }

    const client = await this.prisma.oAuthClient.findUnique({
      where: { clientId: dto.client_id },
      include: { tenant: true, apiApplication: true },
    });

    if (!client || !client.isActive || client.clientSecretHash !== sha256Hex(dto.client_secret)) {
      throw new UnauthorizedException('Invalid OAuth2 client credentials');
    }
    if (client.tenant.status !== 'ACTIVE') {
      throw new UnauthorizedException(`Tenant status is ${client.tenant.status}`);
    }

    const requestedScopes = dto.scope ? dto.scope.split(/\s+/).filter(Boolean) : client.scopes;
    const grantedScopes = requestedScopes.filter((s: string) => client.scopes.includes(s));

    const accessToken = signAccessToken({
      sub: client.clientId,
      tenantId: client.tenantId,
      email: `${client.clientId}@oauth.louiai.io`,
      roles: ['INSTITUTION_DEVELOPER'],
      permissions: grantedScopes.length > 0 ? grantedScopes : client.apiApplication.allowedScopes,
      isPlatformAdmin: false,
      environment: client.environment as 'SANDBOX' | 'PRODUCTION',
      tokenType: 'oauth_client',
    });

    await this.audit.log({
      tenantId: client.tenantId,
      actorType: 'OAUTH_CLIENT',
      action: 'OAUTH_TOKEN_ISSUED',
      resourceType: 'OAuthClient',
      resourceId: client.id,
      ipAddress,
    });

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: Number(process.env.JWT_ACCESS_TTL_SECONDS || 900),
      scope: grantedScopes.join(' '),
      tenant_id: client.tenantId,
      environment: client.environment,
    };
  }
}

@ApiTags('Auth & OAuth2 / OIDC')
@Controller()
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('api/v1/auth/login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Authenticate user and issue JWT + rotating refresh token' })
  login(@Body() dto: LoginDto, @Req() req: any) {
    return this.authService.login(dto, req.ip, req.headers['user-agent']);
  }

  @Public()
  @Post('api/v1/auth/refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rotate refresh token with reuse detection' })
  refresh(@Body() dto: RefreshDto, @Req() req: any) {
    return this.authService.rotateRefreshToken(dto.refreshToken, req.ip, req.headers['user-agent']);
  }

  @Public()
  @Post('api/v1/oauth/token')
  @HttpCode(200)
  @ApiOperation({ summary: 'OAuth 2.0 client_credentials token endpoint' })
  oauthToken(@Body() dto: OAuthTokenDto, @Req() req: any) {
    return this.authService.issueOAuthClientToken(dto, req.ip);
  }

  @Public()
  @Get('.well-known/openid-configuration')
  @ApiOperation({ summary: 'OpenID Connect Discovery Metadata' })
  oidcDiscovery() {
    const base = process.env.PUBLIC_API_URL || 'http://localhost:4000';
    return {
      issuer: 'https://auth.louiai.io',
      token_endpoint: `${base}/api/v1/oauth/token`,
      userinfo_endpoint: `${base}/api/v1/auth/me`,
      grant_types_supported: ['client_credentials', 'refresh_token'],
      response_types_supported: ['token'],
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['HS256', 'RS256'],
      scopes_supported: ['accounts:read', 'payments:validate', 'payments:authorize', 'payments:execute', 'ai:chat', 'voice:stream'],
    };
  }

  @ApiBearerAuth()
  @Get('api/v1/auth/me')
  @ApiOperation({ summary: 'Return authenticated principal and tenant context' })
  me(@Req() req: any) {
    return req.louiaiContext;
  }
}

@Module({
  controllers: [AuthController],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule {}

import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { sha256Hex, verifyAccessToken } from '@louiai/security';
import { RequestContext, TenantEnvironment } from '@louiai/shared-types';
import { PrismaService } from './prisma.service';

export const IS_PUBLIC_KEY = 'isPublic';
export const PLATFORM_ONLY_KEY = 'platformOnly';
export const PERMISSIONS_KEY = 'requiredPermissions';

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
export const PlatformOnly = () => SetMetadata(PLATFORM_ONLY_KEY, true);
export const RequirePermissions = (...permissions: string[]) => SetMetadata(PERMISSIONS_KEY, permissions);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest();
    const authHeader = req.headers['authorization'] as string | undefined;
    const apiKeyHeader = req.headers['x-api-key'] as string | undefined;
    const requestedTenantHeader = req.headers['x-tenant-id'] as string | undefined;
    const correlationId = (req.headers['x-correlation-id'] as string) || cryptoRandomId();

    let ctx: RequestContext | null = null;

    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      try {
        const claims = verifyAccessToken(token);
        const boundTenantId = claims.isPlatformAdmin
          ? requestedTenantHeader || claims.tenantId || 'PLATFORM'
          : claims.tenantId;

        if (!claims.isPlatformAdmin && requestedTenantHeader && requestedTenantHeader !== claims.tenantId) {
          throw new ForbiddenException('Cross-tenant access denied: X-Tenant-Id does not match authenticated tenant');
        }

        if (!boundTenantId) {
          throw new UnauthorizedException('Token missing tenant binding');
        }

        ctx = {
          correlationId,
          tenantId: boundTenantId,
          environment: claims.environment as TenantEnvironment,
          userId: claims.sub,
          roleCodes: claims.roles,
          permissions: claims.permissions,
          authType: claims.tokenType === 'oauth_client' ? 'oauth_client' : 'jwt',
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        };
      } catch (err) {
        if (err instanceof ForbiddenException) throw err;
        throw new UnauthorizedException('Invalid or expired access token');
      }
    } else if (apiKeyHeader) {
      const keyHash = sha256Hex(apiKeyHeader.trim());
      const cred = await this.prisma.apiCredential.findFirst({
        where: { keyHash, status: 'ACTIVE' },
        include: { apiApplication: true, tenant: true },
      });

      if (!cred || (cred.expiresAt && cred.expiresAt < new Date())) {
        throw new UnauthorizedException('Invalid, expired, or revoked API key');
      }
      if (cred.tenant.status !== 'ACTIVE') {
        throw new ForbiddenException(`Institution tenant status is ${cred.tenant.status}`);
      }
      if (requestedTenantHeader && requestedTenantHeader !== cred.tenantId) {
        throw new ForbiddenException('Cross-tenant access denied: API key belongs to a different tenant');
      }

      // Production mTLS check when configured on institution
      if (
        cred.environment === 'PRODUCTION' &&
        process.env.MTLS_REQUIRED_FOR_PRODUCTION === 'true' &&
        req.headers['x-ssl-client-verify'] !== 'SUCCESS'
      ) {
        throw new ForbiddenException('Mutual TLS client certificate verification required for production credentials');
      }

      await this.prisma.apiCredential.update({
        where: { id: cred.id },
        data: { lastUsedAt: new Date() },
      });

      ctx = {
        correlationId,
        tenantId: cred.tenantId,
        environment: cred.environment as TenantEnvironment,
        apiApplicationId: cred.apiApplicationId,
        roleCodes: ['INSTITUTION_DEVELOPER'],
        permissions: cred.apiApplication.allowedScopes,
        authType: 'api_key',
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      };
    } else {
      throw new UnauthorizedException('Missing Bearer token or X-API-Key header');
    }

    const platformOnly = this.reflector.getAllAndOverride<boolean>(PLATFORM_ONLY_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (platformOnly) {
      const isPlatform =
        ctx.roleCodes.includes('PLATFORM_SUPER_ADMIN') ||
        ctx.roleCodes.includes('PLATFORM_SECURITY_ADMIN');
      if (!isPlatform) {
        throw new ForbiddenException('Platform-owner administrator privileges required');
      }
    }

    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (requiredPermissions && requiredPermissions.length > 0) {
      const isSuper = ctx.roleCodes.includes('PLATFORM_SUPER_ADMIN');
      if (!isSuper) {
        const hasAll = requiredPermissions.every((p) => ctx!.permissions.includes(p));
        if (!hasAll) {
          throw new ForbiddenException(`Missing required permission(s): ${requiredPermissions.join(', ')}`);
        }
      }
    }

    req.louiaiContext = ctx;
    return true;
  }
}

function cryptoRandomId(): string {
  return `corr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

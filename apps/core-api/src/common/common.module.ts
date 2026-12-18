import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit.service';
import { AuthGuard } from './auth.guard';
import { PrismaService } from './prisma.service';
import { RedisService } from './redis.service';

@Global()
@Module({
  providers: [PrismaService, RedisService, AuditService, AuthGuard],
  exports: [PrismaService, RedisService, AuditService, AuthGuard],
})
export class CommonModule {}

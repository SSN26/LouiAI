import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient, TenantScopedDatabase } from '@louiai/database';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private connected = false;

  async onModuleInit() {
    try {
      await this.$connect();
      this.connected = true;
    } catch (err) {
      this.connected = false;
      console.warn(
        `[PrismaService] Database connection deferred (${err instanceof Error ? err.message : 'unavailable'}). Check DATABASE_URL.`,
      );
    }
  }

  async onModuleDestroy() {
    if (this.connected) {
      await this.$disconnect();
    }
  }

  async isHealthy(): Promise<boolean> {
    try {
      await this.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }

  forTenant(tenantId: string): TenantScopedDatabase {
    return new TenantScopedDatabase(this, tenantId);
  }
}

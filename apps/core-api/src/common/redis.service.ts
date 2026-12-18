import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private client: Redis | null = null;
  private isConnected = false;
  private readonly memoryStore = new Map<string, { value: string; expiresAt?: number }>();

  async onModuleInit() {
    if (process.env.USE_IN_MEMORY_FALLBACK === 'true' || process.env.NODE_ENV === 'test') {
      this.isConnected = false;
      return;
    }
    const url = process.env.REDIS_URL || 'redis://localhost:6379';
    try {
      this.client = new Redis(url, {
        maxRetriesPerRequest: 1,
        lazyConnect: true,
        connectTimeout: 2000,
        retryStrategy: (times) => (times > 2 ? null : 500),
      });
      this.client.on('error', () => {
        this.isConnected = false;
      });
      await this.client.connect();
      this.isConnected = true;
    } catch {
      this.isConnected = false;
      this.client?.disconnect();
      this.client = null;
      console.warn('[RedisService] Redis unreachable at startup; using in-memory lock/cache fallback for dev.');
    }
  }

  async onModuleDestroy() {
    if (this.client) {
      if (this.isConnected) {
        await this.client.quit();
      } else {
        this.client.disconnect();
      }
      this.client = null;
    }
  }

  async isHealthy(): Promise<{ healthy: boolean; mode: 'redis' | 'memory-fallback' }> {
    if (this.client && this.isConnected) {
      try {
        const pong = await this.client.ping();
        return { healthy: pong === 'PONG', mode: 'redis' };
      } catch {
        this.isConnected = false;
      }
    }
    return { healthy: process.env.USE_IN_MEMORY_FALLBACK === 'true' || process.env.NODE_ENV !== 'production', mode: 'memory-fallback' };
  }

  async get(key: string): Promise<string | null> {
    if (this.client && this.isConnected) {
      return this.client.get(key);
    }
    const item = this.memoryStore.get(key);
    if (!item) return null;
    if (item.expiresAt && Date.now() > item.expiresAt) {
      this.memoryStore.delete(key);
      return null;
    }
    return item.value;
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (this.client && this.isConnected) {
      if (ttlSeconds) {
        await this.client.set(key, value, 'EX', ttlSeconds);
      } else {
        await this.client.set(key, value);
      }
      return;
    }
    this.memoryStore.set(key, {
      value,
      expiresAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : undefined,
    });
  }

  async setNx(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    if (this.client && this.isConnected) {
      const res = await this.client.set(key, value, 'EX', ttlSeconds, 'NX');
      return res === 'OK';
    }
    const existing = await this.get(key);
    if (existing !== null) return false;
    await this.set(key, value, ttlSeconds);
    return true;
  }

  async del(key: string): Promise<void> {
    if (this.client && this.isConnected) {
      await this.client.del(key);
      return;
    }
    this.memoryStore.delete(key);
  }

  async acquireLock(lockKey: string, ttlSeconds = 15): Promise<string | null> {
    const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const acquired = await this.setNx(`lock:${lockKey}`, token, ttlSeconds);
    return acquired ? token : null;
  }

  async releaseLock(lockKey: string, token: string): Promise<void> {
    const current = await this.get(`lock:${lockKey}`);
    if (current === token) {
      await this.del(`lock:${lockKey}`);
    }
  }
}

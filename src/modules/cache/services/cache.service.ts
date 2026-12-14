import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

const DEFAULT_CACHE_TTL_SECONDS = 15;
const CACHE_REQUEST_TIMEOUT_MS = 800;

@Injectable()
export class CacheService implements OnModuleDestroy {
  private readonly logger = new Logger(CacheService.name);
  private readonly client: Redis;

  constructor() {
    const redisUrl = process.env.REDIS_URL;

    if (!redisUrl) {
      throw new Error('REDIS_URL environment variable is not defined');
    }

    this.client = new Redis(redisUrl, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 1000,
      commandTimeout: CACHE_REQUEST_TIMEOUT_MS,
      retryStrategy: (times) => Math.min(times * 200, 2000),
    });

    this.client.on('error', (error) => {
      this.logger.warn(`Redis error: ${error.message}`);
    });

    void this.client.connect().catch((error: Error) => {
      this.logger.warn(`Redis connection failed: ${error.message}`);
    });
  }

  private async execute<T>(
    operation: string,
    task: () => Promise<T>,
    fallback?: T,
  ): Promise<T | undefined> {
    try {
      return await task();
    } catch (error) {
      this.logger.warn(
        `Redis ${operation} failed: ${error instanceof Error ? error.message : String(error)}`,
      );

      return fallback;
    }
  }

  async get<T>(key: string): Promise<T | null> {
    const value = await this.execute('GET', () => this.client.get(key), null);

    return value ? (JSON.parse(value) as T) : null;
  }

  async set(key: string, value: unknown, ttlSeconds = DEFAULT_CACHE_TTL_SECONDS): Promise<void> {
    await this.execute('SET', async () => {
      const serialized = JSON.stringify(value);

      if (serialized !== undefined) {
        await this.client.set(key, serialized, 'EX', ttlSeconds);
      }
    });
  }

  async increment(key: string): Promise<void> {
    await this.execute('INCR', () => this.client.incr(key));
  }

  async delete(key: string): Promise<void> {
    await this.execute('DEL', () => this.client.del(key));
  }

  onModuleDestroy(): void {
    this.client.disconnect();
  }
}

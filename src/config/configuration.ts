export const configuration = () => ({
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL,
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  nodeEnv: process.env.NODE_ENV ?? 'development',
  bookingTtlMs: Number(process.env.BOOKING_TTL_MS ?? 5 * 60 * 1000),
});

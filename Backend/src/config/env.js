import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  API_BASE_URL: z.string().url().default('http://localhost:3000'),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),

  DB_HOST: z.string().default('mysql'),
  DB_PORT: z.coerce.number().int().positive().default(3306),
  DB_NAME: z.string().default('mawja'),
  DB_USER: z.string().default('mawja'),
  DB_PASSWORD: z.string().default('change-me'),

  REDIS_URL: z.string().default('redis://redis:6379'),
  CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  GRID_STALE_THRESHOLD_MINUTES: z.coerce.number().int().positive().default(90),
  SNAPSHOT_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
  RISK_REFRESH_SCHEDULE_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(900000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),

  JWT_SECRET: z
    .string()
    .min(32, 'JWT_SECRET must be at least 32 characters')
    .default('development-only-secret-change-me-123456'),
  JWT_EXPIRES_IN: z.enum(['5m', '10m', '15m']).default('15m'),
  JWT_REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  AUTH_LOCKOUT_THRESHOLD: z.coerce.number().int().min(3).max(20).default(5),
  AUTH_LOCKOUT_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  EMAIL_VERIFICATION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(120).default(30),
  CRON_SECRET: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().min(32).optional(),
  ),
  ADMIN_EMAIL: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().email().optional(),
  ),
  ADMIN_PASSWORD: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().min(12).optional(),
  ),

  ANTHROPIC_API_KEY: z.string().optional(),
  CLAUDE_MODEL: z.string().default('claude-sonnet-5-5'),
  AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  AI_DAILY_TOKEN_BUDGET: z.coerce.number().int().positive().default(100000),

  OPEN_METEO_API_KEY: z.string().optional(),
  OPEN_METEO_MARINE_URL: z.string().url().default('https://marine-api.open-meteo.com/v1/marine'),
  OPEN_METEO_FORECAST_URL: z.string().url().default('https://api.open-meteo.com/v1/forecast'),
  OPEN_METEO_TIMEZONE: z.string().default('Africa/Cairo'),

  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().optional(),

  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().optional(),
  SMTP_SECURE: z.enum(['true', 'false']).optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM: z.string().optional(),

  RISK_WEIGHTS_PATH: z.string().default('./config/risk-weights.json'),
});

export function validateEnv(source = process.env) {
  const result = envSchema.safeParse(source);

  if (!result.success) {
    const details = result.error.errors
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  if (
    result.data.NODE_ENV === 'production' &&
    (!source.JWT_SECRET || result.data.JWT_SECRET === 'development-only-secret-change-me-123456')
  ) {
    throw new Error('Invalid environment configuration: JWT_SECRET must be set in production');
  }

  if (
    result.data.NODE_ENV === 'production' &&
    new URL(result.data.API_BASE_URL).protocol !== 'https:'
  ) {
    throw new Error('Invalid environment configuration: API_BASE_URL must use HTTPS in production');
  }

  return {
    ...result.data,
    corsOrigins: result.data.CORS_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  };
}

export const env = validateEnv();

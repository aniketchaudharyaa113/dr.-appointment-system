import { z } from 'zod';
import * as dotenv from 'dotenv';
import { DEFAULT_PLATFORM_COMMISSION_BPS, CLINIC_TIMEZONE as SHARED_CLINIC_TIMEZONE } from '@medibook/shared';

dotenv.config();

const strictBooleanEnv = z.preprocess((val) => {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') {
    if (val === 1) return true;
    if (val === 0) return false;
  }
  if (typeof val === 'string') {
    const normalized = val.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0' || normalized === '') return false;
  }
  return val;
}, z.boolean());

const optionalSecretMin8 = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.string().min(8).optional(),
);

export const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    PORT: z.coerce.number().default(4000),
    HOST: z.string().default('0.0.0.0'),
    DATABASE_URL: z.string().url(),
    REDIS_URL: z.string().min(1, 'REDIS_URL is required'),
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
    JWT_EXPIRES_IN: z.string().default('15m'),
    REFRESH_TOKEN_EXPIRES_DAYS: z.coerce.number().default(7),
    CORS_ORIGIN: z.string().default('http://localhost:3000'),
    COOKIE_SECRET: z.string().min(16, 'COOKIE_SECRET must be at least 16 characters'),
    CLINIC_TIMEZONE: z.string().default(SHARED_CLINIC_TIMEZONE),
    PLATFORM_COMMISSION_BPS: z.coerce.number().int().min(0).max(10000).default(DEFAULT_PLATFORM_COMMISSION_BPS),
    ENABLE_DEV_ENDPOINTS: strictBooleanEnv.default(false),
    // Payments (fail-fast: no hardcoded secret defaults; STRIPE disabled until real integration exists)
    PAYMENT_PROVIDER: z.enum(['RAZORPAY', 'FAKE']).default('FAKE'),
    PAYMENT_WEBHOOK_SECRET: optionalSecretMin8,
    RAZORPAY_KEY_ID: z.preprocess(
      (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
      z.string().optional(),
    ),
    RAZORPAY_KEY_SECRET: optionalSecretMin8,
    RAZORPAY_WEBHOOK_SECRET: optionalSecretMin8,
    // LiveKit (no hardcoded secret defaults)
    LIVEKIT_API_KEY: z.string().min(3, 'LIVEKIT_API_KEY is required'),
    LIVEKIT_API_SECRET: z.string().min(16, 'LIVEKIT_API_SECRET must be at least 16 characters'),
    LIVEKIT_URL: z.string().default('ws://localhost:7880'),
    // MinIO / S3 (no hardcoded secret defaults)
    MINIO_ENDPOINT: z.string().default('localhost'),
    MINIO_PORT: z.coerce.number().default(9000),
    MINIO_USE_SSL: z
      .string()
      .transform((v) => v === 'true')
      .default('false'),
    MINIO_ACCESS_KEY: z.string().min(3, 'MINIO_ACCESS_KEY is required'),
    MINIO_SECRET_KEY: z.string().min(3, 'MINIO_SECRET_KEY is required'),
    MINIO_BUCKET: z.string().default('medibook-records'),
    MINIO_PUBLIC_URL: z.string().optional(),
    // SMTP / Mailpit
    SMTP_HOST: z.string().default('localhost'),
    SMTP_PORT: z.coerce.number().default(1025),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    // AI Service
    AI_SERVICE_URL: z.string().default('http://localhost:8000'),
    AI_INTERNAL_TOKEN: z.string().optional(),
    // Search & Indexing Engine (Elasticsearch / Lucene — optional, falls back to pgvector + tsvector hybrid)
    ELASTICSEARCH_URL: z.preprocess(
      (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
      z.string().url().optional(),
    ),
    ELASTICSEARCH_INDEX_PREFIX: z.string().default('curabridge'),
    METRICS_TOKEN: z.preprocess(
      (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
      z.string().min(8).optional(),
    ),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production') {
      if (data.PAYMENT_PROVIDER === 'FAKE') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['PAYMENT_PROVIDER'],
          message: 'PAYMENT_PROVIDER=FAKE is forbidden when NODE_ENV=production',
        });
      }

      if (data.ENABLE_DEV_ENDPOINTS) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ENABLE_DEV_ENDPOINTS'],
          message: 'ENABLE_DEV_ENDPOINTS must be false when NODE_ENV=production',
        });
      }

      if (!data.AI_INTERNAL_TOKEN || data.AI_INTERNAL_TOKEN.trim().length < 16) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['AI_INTERNAL_TOKEN'],
          message: 'AI_INTERNAL_TOKEN (>= 16 chars) is required when NODE_ENV=production',
        });
      }

      const weakSecrets: Array<[keyof typeof data, string[]]> = [
        ['JWT_SECRET', ['medibook-production-jwt-secret-key-32chars-min', 'changeme']],
        ['COOKIE_SECRET', ['medibook-super-secure-cookie-secret-32-chars', 'changeme']],
        ['LIVEKIT_API_KEY', ['devkey']],
        ['LIVEKIT_API_SECRET', ['secret_32_characters_minimum_len', 'secret']],
        ['MINIO_ACCESS_KEY', ['minioadmin']],
        ['MINIO_SECRET_KEY', ['minioadmin']],
        ['RAZORPAY_WEBHOOK_SECRET', ['webhook_secret_123']],
        ['PAYMENT_WEBHOOK_SECRET', ['fake_webhook_secret_for_testing_123', 'dev_webhook_secret_key_for_hmac_verification']],
        ['AI_INTERNAL_TOKEN', ['changeme', 'dev-internal-token']],
      ];

      for (const [key, forbidden] of weakSecrets) {
        const val = data[key];
        if (typeof val === 'string' && forbidden.includes(val)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [key],
            message: `${String(key)} must not use a known weak/default value in production`,
          });
        }
      }
    }
    if (data.PAYMENT_PROVIDER === 'FAKE' && !data.PAYMENT_WEBHOOK_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['PAYMENT_WEBHOOK_SECRET'],
        message: 'PAYMENT_WEBHOOK_SECRET is required when PAYMENT_PROVIDER=FAKE',
      });
    }
    if (
      data.PAYMENT_PROVIDER === 'RAZORPAY' &&
      (!data.RAZORPAY_KEY_ID || !data.RAZORPAY_KEY_SECRET || !data.RAZORPAY_WEBHOOK_SECRET)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['RAZORPAY_WEBHOOK_SECRET'],
        message: 'RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET are required',
      });
    }
  });

export type EnvConfig = z.infer<typeof EnvSchema>;

export function validateEnv(): EnvConfig {
  const result = EnvSchema.safeParse(process.env);
  if (!result.success) {
    const errors = result.error.format();
    console.error('❌ Environment validation failed:', JSON.stringify(errors, null, 2));
    throw new Error('Invalid environment configuration');
  }
  return result.data;
}

export const env = validateEnv();

import 'dotenv/config';

const getEnv = (key: string): string => {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
};

const validateUrl = (value: string, key: string): string => {
  try {
    const parsed = new URL(value);
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    throw new Error(`Invalid URL for environment variable ${key}: ${value}`);
  }
};

const NODE_ENV = process.env.NODE_ENV ?? 'development';
const rawFrontendUrl =
  NODE_ENV === 'production'
    ? getEnv('FRONTEND_URL')
    : (process.env.FRONTEND_URL ?? 'http://localhost:3000');

const validatedFrontendUrl = validateUrl(rawFrontendUrl, 'FRONTEND_URL');

const rawJwksUrl =
  NODE_ENV === 'production'
    ? getEnv('AUTH_JWKS_URL')
    : (process.env.AUTH_JWKS_URL ?? `${validatedFrontendUrl}/api/auth/jwks`);

const rawIssuer =
  NODE_ENV === 'production'
    ? getEnv('AUTH_ISSUER')
    : (process.env.AUTH_ISSUER ?? validatedFrontendUrl);

const rawAudience =
  NODE_ENV === 'production'
    ? getEnv('AUTH_AUDIENCE')
    : (process.env.AUTH_AUDIENCE ?? validatedFrontendUrl);

const rawBackendUrl =
  NODE_ENV === 'production'
    ? getEnv('BACKEND_URL')
    : (process.env.BACKEND_URL ?? `http://localhost:${process.env.PORT ?? 5000}`);

export const env = {
  PORT: Number(process.env.PORT ?? 5000),
  NODE_ENV,
  DATABASE_URL: getEnv('DATABASE_URL'),
  FRONTEND_URL: validatedFrontendUrl,
  BACKEND_URL: validateUrl(rawBackendUrl, 'BACKEND_URL'),
  AUTH_JWKS_URL: validateUrl(rawJwksUrl, 'AUTH_JWKS_URL'),
  AUTH_ISSUER: validateUrl(rawIssuer, 'AUTH_ISSUER'),
  AUTH_AUDIENCE: validateUrl(rawAudience, 'AUTH_AUDIENCE'),
  CLOUDINARY_CLOUD_NAME:
    NODE_ENV === 'production'
      ? getEnv('CLOUDINARY_CLOUD_NAME')
      : (process.env.CLOUDINARY_CLOUD_NAME ?? ''),
  CLOUDINARY_API_KEY:
    NODE_ENV === 'production'
      ? getEnv('CLOUDINARY_API_KEY')
      : (process.env.CLOUDINARY_API_KEY ?? ''),
  CLOUDINARY_API_SECRET:
    NODE_ENV === 'production'
      ? getEnv('CLOUDINARY_API_SECRET')
      : (process.env.CLOUDINARY_API_SECRET ?? ''),
  SSLCOMMERZ_STORE_ID:
    NODE_ENV === 'production'
      ? getEnv('SSLCOMMERZ_STORE_ID')
      : (process.env.SSLCOMMERZ_STORE_ID ?? ''),
  SSLCOMMERZ_STORE_PASSWORD:
    NODE_ENV === 'production'
      ? getEnv('SSLCOMMERZ_STORE_PASSWORD')
      : (process.env.SSLCOMMERZ_STORE_PASSWORD ?? ''),
  SSLCOMMERZ_IS_LIVE: process.env.SSLCOMMERZ_IS_LIVE === 'true',
  SSLCOMMERZ_API_BASE_URL:
    process.env.SSLCOMMERZ_API_BASE_URL ?? 'https://sandbox.sslcommerz.com',
  GEMINI_API_KEY: process.env.GEMINI_API_KEY ?? '',
  GEMINI_MODEL: process.env.GEMINI_MODEL ?? 'gemini-2.5-flash',
  GEMINI_API_BASE_URL:
    process.env.GEMINI_API_BASE_URL ??
    'https://generativelanguage.googleapis.com/v1beta',
};
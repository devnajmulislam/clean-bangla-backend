import 'dotenv/config';

const getEnv = (key: string): string => {
  const value = process.env[key]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
};

const getOptionalEnv = (key: string, fallback = ''): string => {
  return process.env[key]?.trim() ?? fallback;
};

const validateUrl = (value: string, key: string): string => {
  try {
    const parsed = new URL(value.trim());
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    throw new Error(`Invalid URL for environment variable ${key}: ${value}`);
  }
};

const NODE_ENV = getOptionalEnv('NODE_ENV', 'development') || 'development';
const rawFrontendUrl =
  NODE_ENV === 'production'
    ? getEnv('FRONTEND_URL')
    : getOptionalEnv('FRONTEND_URL', 'http://localhost:3000') ||
      'http://localhost:3000';

const validatedFrontendUrl = validateUrl(rawFrontendUrl, 'FRONTEND_URL');

const rawJwksUrl =
  NODE_ENV === 'production'
    ? getEnv('AUTH_JWKS_URL')
    : getOptionalEnv('AUTH_JWKS_URL', `${validatedFrontendUrl}/api/auth/jwks`) ||
      `${validatedFrontendUrl}/api/auth/jwks`;

const rawIssuer =
  NODE_ENV === 'production'
    ? getEnv('AUTH_ISSUER')
    : getOptionalEnv('AUTH_ISSUER', validatedFrontendUrl) ||
      validatedFrontendUrl;

const rawAudience =
  NODE_ENV === 'production'
    ? getEnv('AUTH_AUDIENCE')
    : getOptionalEnv('AUTH_AUDIENCE', validatedFrontendUrl) ||
      validatedFrontendUrl;

const rawBackendUrl =
  NODE_ENV === 'production'
    ? getEnv('BACKEND_URL')
    : getOptionalEnv('BACKEND_URL', `http://localhost:${process.env.PORT ?? 5000}`) ||
      `http://localhost:${process.env.PORT ?? 5000}`;

// CleanBangla supports the SSLCOMMERZ Sandbox gateway only. There is no live
// payment switch; these notices never include credentials or URLs.
if (getOptionalEnv('SSLCOMMERZ_IS_LIVE').toLowerCase() === 'true') {
  console.warn(
    '[payment] SSLCOMMERZ_IS_LIVE is not supported and is ignored. The Sandbox gateway is always used.',
  );
}
if (NODE_ENV === 'production' && getOptionalEnv('SSLCOMMERZ_API_BASE_URL')) {
  console.warn(
    '[payment] SSLCOMMERZ_API_BASE_URL is ignored in production. The Sandbox gateway is always used.',
  );
}

export const env = {
  PORT: Number(getOptionalEnv('PORT', '5000') || 5000),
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
      : getOptionalEnv('CLOUDINARY_CLOUD_NAME'),
  CLOUDINARY_API_KEY:
    NODE_ENV === 'production'
      ? getEnv('CLOUDINARY_API_KEY')
      : getOptionalEnv('CLOUDINARY_API_KEY'),
  CLOUDINARY_API_SECRET:
    NODE_ENV === 'production'
      ? getEnv('CLOUDINARY_API_SECRET')
      : getOptionalEnv('CLOUDINARY_API_SECRET'),
  SSLCOMMERZ_STORE_ID:
    NODE_ENV === 'production'
      ? getEnv('SSLCOMMERZ_STORE_ID')
      : getOptionalEnv('SSLCOMMERZ_STORE_ID'),
  SSLCOMMERZ_STORE_PASSWORD:
    NODE_ENV === 'production'
      ? getEnv('SSLCOMMERZ_STORE_PASSWORD')
      : getOptionalEnv('SSLCOMMERZ_STORE_PASSWORD'),
  // Raw override (no default). Whether it is honored is decided by
  // resolveGatewayBaseUrl(): never in production, loopback hosts only elsewhere.
  SSLCOMMERZ_API_BASE_URL: getOptionalEnv('SSLCOMMERZ_API_BASE_URL'),
  GEMINI_API_KEY: getOptionalEnv('GEMINI_API_KEY'),
  GEMINI_MODEL:
    getOptionalEnv('GEMINI_MODEL', 'gemini-2.5-flash') || 'gemini-2.5-flash',
  GEMINI_API_BASE_URL:
    getOptionalEnv(
      'GEMINI_API_BASE_URL',
      'https://generativelanguage.googleapis.com/v1beta',
    ) || 'https://generativelanguage.googleapis.com/v1beta',
};
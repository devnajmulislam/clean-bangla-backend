import { env } from '../../config/env.js';
import AppError from '../../errors/AppError.js';
import {
  interpretTransactionQuery,
  resolveGatewayBaseUrl,
  type GatewayQueryOutcome,
} from './sslcommerz.gateway.js';

export interface SslCommerzSessionParams {
  tranId: string;
  amount: number;
  currency: string;
  productName: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  customerAddress: string;
  customerCity: string;
  successUrl: string;
  failUrl: string;
  cancelUrl: string;
  ipnUrl: string;
}

export interface SslCommerzSessionResult {
  gatewayPageUrl: string;
  sessionKey: string;
}

export interface SslCommerzValidationResult {
  status: string;
  tran_id?: string;
  val_id?: string;
  amount?: string | number;
  currency_type?: string;
  currency?: string;
  bank_tran_id?: string;
  card_type?: string;
  [key: string]: unknown;
}

/**
 * Sandbox-only gateway selection. Production always resolves to the Sandbox
 * gateway; a local override is honored outside production for loopback hosts
 * only (mock gateway in automated tests).
 */
function getBaseUrl(): string {
  return resolveGatewayBaseUrl({
    nodeEnv: env.NODE_ENV,
    overrideUrl: env.SSLCOMMERZ_API_BASE_URL,
  });
}

function assertCredentials(): { storeId: string; storePassword: string } {
  if (!env.SSLCOMMERZ_STORE_ID || !env.SSLCOMMERZ_STORE_PASSWORD) {
    throw new AppError(
      500,
      'SSLCOMMERZ credentials are not configured on the server',
    );
  }
  return {
    storeId: env.SSLCOMMERZ_STORE_ID,
    storePassword: env.SSLCOMMERZ_STORE_PASSWORD,
  };
}

export async function createSslCommerzSession(
  params: SslCommerzSessionParams,
): Promise<SslCommerzSessionResult> {
  const { storeId, storePassword } = assertCredentials();
  const baseUrl = getBaseUrl();

  const body = new URLSearchParams({
    store_id: storeId,
    store_passwd: storePassword,
    total_amount: params.amount.toFixed(2),
    currency: params.currency,
    tran_id: params.tranId,
    success_url: params.successUrl,
    fail_url: params.failUrl,
    cancel_url: params.cancelUrl,
    ipn_url: params.ipnUrl,
    shipping_method: 'NO',
    product_name: params.productName,
    product_category: 'WasteCollection',
    product_profile: 'general',
    cus_name: params.customerName,
    cus_email: params.customerEmail,
    cus_add1: params.customerAddress,
    cus_city: params.customerCity,
    cus_country: 'Bangladesh',
    cus_phone: params.customerPhone,
  });

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/gwprocess/v4/api.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new AppError(502, 'Unable to reach SSLCOMMERZ payment gateway');
  }

  const data = (await response.json().catch(() => ({}))) as {
    status?: string;
    GatewayPageURL?: string;
    sessionkey?: string;
    failedreason?: string;
  };

  if (
    !response.ok ||
    data.status !== 'SUCCESS' ||
    !data.GatewayPageURL ||
    !data.sessionkey
  ) {
    throw new AppError(
      502,
      data.failedreason || 'Failed to initialize SSLCOMMERZ payment session',
    );
  }

  return {
    gatewayPageUrl: data.GatewayPageURL,
    sessionKey: data.sessionkey,
  };
}

export async function validateSslCommerzTransaction(
  valId: string,
): Promise<SslCommerzValidationResult> {
  const { storeId, storePassword } = assertCredentials();
  const baseUrl = getBaseUrl();

  const qs = new URLSearchParams({
    val_id: valId,
    store_id: storeId,
    store_passwd: storePassword,
    format: 'json',
  });

  let response: Response;
  try {
    response = await fetch(
      `${baseUrl}/validator/api/validationserverAPI.php?${qs.toString()}`,
      {
        method: 'GET',
        signal: AbortSignal.timeout(15000),
      },
    );
  } catch {
    throw new AppError(502, 'Unable to verify payment with SSLCOMMERZ');
  }

  if (!response.ok) {
    throw new AppError(502, 'SSLCOMMERZ validation API returned an error');
  }

  const data = (await response
    .json()
    .catch(() => ({}))) as SslCommerzValidationResult;
  if (!data || typeof data.status !== 'string') {
    throw new AppError(502, 'Invalid response from SSLCOMMERZ validation API');
  }

  return data;
}

/**
 * Transaction Query by merchant transaction ID
 * (GET /validator/api/merchantTransIDvalidationAPI.php?tran_id=...).
 *
 * Never throws for gateway/network problems: any failure is reported as an
 * UNKNOWN outcome so callers preserve the current (PENDING) state. Neither the
 * request URL nor credentials are ever logged.
 */
export async function queryTransactionByTranId(
  tranId: string,
): Promise<GatewayQueryOutcome> {
  if (!env.SSLCOMMERZ_STORE_ID || !env.SSLCOMMERZ_STORE_PASSWORD) {
    return { kind: 'UNKNOWN', reason: 'credentials-not-configured' };
  }

  const qs = new URLSearchParams({
    tran_id: tranId,
    store_id: env.SSLCOMMERZ_STORE_ID,
    store_passwd: env.SSLCOMMERZ_STORE_PASSWORD,
    v: '1',
    format: 'json',
  });

  let response: Response;
  try {
    response = await fetch(
      `${getBaseUrl()}/validator/api/merchantTransIDvalidationAPI.php?${qs.toString()}`,
      { method: 'GET', signal: AbortSignal.timeout(10000) },
    );
  } catch {
    return { kind: 'UNKNOWN', reason: 'gateway-unreachable' };
  }

  if (!response.ok) {
    return { kind: 'UNKNOWN', reason: `gateway-http-${response.status}` };
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { kind: 'UNKNOWN', reason: 'gateway-invalid-json' };
  }

  return interpretTransactionQuery(tranId, body);
}

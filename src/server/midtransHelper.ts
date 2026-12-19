import { createHash, timingSafeEqual } from 'node:crypto';

export function getMidtransServerKey(): string {
  if ((process.env.MIDTRANS_MODE || '').trim().toLowerCase() === 'simulation') {
    return '';
  }
  const raw = (process.env.MIDTRANS_SERVER_KEY || '').trim();
  if (!raw || /xxxx|placeholder|your[-_]|changeme|example/i.test(raw)) {
    return '';
  }
  return raw;
}

export function isMidtransLiveMode(): boolean {
  return Boolean(getMidtransServerKey());
}

export function getMidtransBaseUrl(): string {
  return process.env.MIDTRANS_IS_PRODUCTION === 'true'
    ? 'https://api.midtrans.com'
    : 'https://api.sandbox.midtrans.com';
}

export function getEffectiveWebhookSecret(): string {
  return getMidtransServerKey() || process.env.MIDTRANS_SIMULATION_KEY || 'pos-multicabang-qris-sim-2026';
}

export function computeMidtransSignature(
  orderId: string,
  statusCode: string,
  grossAmount: string,
  serverKey: string
): string {
  return createHash('sha512')
    .update(`${orderId}${statusCode}${grossAmount}${serverKey}`)
    .digest('hex');
}

function safeCompareHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a.toLowerCase(), 'utf8'), Buffer.from(b.toLowerCase(), 'utf8'));
  } catch {
    return false;
  }
}

export function verifyMidtransWebhook(params: {
  orderId: string;
  statusCode?: string;
  grossAmountRaw?: unknown;
  expectedGrossAmount: number;
  signatureKey?: string;
}): { ok: true } | { ok: false; statusCode: 400 | 403; error: string } {
  const { orderId, statusCode = '200', grossAmountRaw, expectedGrossAmount, signatureKey } = params;
  const sig = String(signatureKey || '').trim();
  if (!sig) {
    return { ok: false, statusCode: 403, error: 'Signature webhook wajib disertakan' };
  }

  const grossStr = String(grossAmountRaw ?? '').trim();
  const parsedAmount = Number(grossStr);
  if (!grossStr || !Number.isFinite(parsedAmount) || Math.round(parsedAmount) !== Math.round(expectedGrossAmount)) {
    return {
      ok: false,
      statusCode: 400,
      error: `Nominal webhook tidak sesuai dengan tagihan QRIS (diharapkan ${expectedGrossAmount})`,
    };
  }

  const secret = getEffectiveWebhookSecret();
  const expectedSigExact = computeMidtransSignature(orderId, String(statusCode), grossStr, secret);
  if (!safeCompareHex(sig, expectedSigExact)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Signature SHA-512 Midtrans tidak valid',
    };
  }

  return { ok: true };
}

function computeCrc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function buildSimulatedQrString(orderId: string): string {
  const ref = orderId.replace(/[^A-Z0-9]/gi, '').slice(-10).padStart(10, '0');
  const basePayload =
    `000201010212` +
    `26600016ID.CO.MIDTRANS.WWW01189360091800000000000214${ref}` +
    `5204541153033605802ID5914POS MULTICABANG6007CIREBON` +
    `62140110${ref}6304`;
  return `${basePayload}${computeCrc16Ccitt(basePayload)}`;
}

export async function chargeMidtransQrisGateway(params: {
  orderId: string;
  grossAmount: number;
  cashierName: string;
}): Promise<{
  qrString: string;
  expiresAt: string;
  mode: 'live_sandbox' | 'simulation';
  raw?: Record<string, unknown>;
}> {
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const serverKey = getMidtransServerKey();

  if (!serverKey) {
    return {
      qrString: buildSimulatedQrString(params.orderId),
      expiresAt,
      mode: 'simulation',
    };
  }

  const authHeader = `Basic ${Buffer.from(`${serverKey}:`).toString('base64')}`;
  const res = await fetch(`${getMidtransBaseUrl()}/v2/charge`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: authHeader,
    },
    body: JSON.stringify({
      payment_type: 'qris',
      transaction_details: {
        order_id: params.orderId,
        gross_amount: Math.round(params.grossAmount),
      },
      custom_expiry: {
        expiry_duration: 15,
        unit: 'minute',
      },
    }),
    signal: AbortSignal.timeout(10000),
  });

  const payload = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok || (payload.status_code && !String(payload.status_code).startsWith('2'))) {
    throw new Error(payload.status_message || `Midtrans charge HTTP ${res.status}`);
  }

  const actions = Array.isArray(payload.actions) ? payload.actions : [];
  const qrAction = actions.find((a: any) => a?.name === 'generate-qr-code');
  const qrString = String(payload.qr_string || qrAction?.url || buildSimulatedQrString(params.orderId));
  const resolvedExpiry = payload.expiry_time ? new Date(String(payload.expiry_time).replace(' ', 'T') + '+07:00').toISOString() : expiresAt;

  return {
    qrString,
    expiresAt: resolvedExpiry,
    mode: 'live_sandbox',
    raw: payload,
  };
}

export async function fetchMidtransStatusGateway(orderId: string): Promise<{
  liveChecked: boolean;
  transactionStatus?: string;
  statusCode?: string;
  grossAmount?: string;
  raw?: Record<string, unknown>;
}> {
  const serverKey = getMidtransServerKey();
  if (!serverKey) {
    return { liveChecked: false };
  }

  const authHeader = `Basic ${Buffer.from(`${serverKey}:`).toString('base64')}`;
  const res = await fetch(`${getMidtransBaseUrl()}/v2/${encodeURIComponent(orderId)}/status`, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: authHeader,
    },
    signal: AbortSignal.timeout(10000),
  });

  const payload = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    throw new Error(payload.status_message || `Midtrans status HTTP ${res.status}`);
  }

  return {
    liveChecked: true,
    transactionStatus: String(payload.transaction_status || '').toLowerCase(),
    statusCode: String(payload.status_code || '200'),
    grossAmount: String(payload.gross_amount || ''),
    raw: payload,
  };
}

export async function refundMidtransGateway(params: {
  orderId: string;
  refundKey: string;
  amount: number;
  reason: string;
}): Promise<{
  mode: 'live_sandbox' | 'simulation';
  statusCode: string;
  transactionStatus: string;
  refundKey: string;
  raw: Record<string, unknown>;
}> {
  const serverKey = getMidtransServerKey();
  if (!serverKey) {
    return {
      mode: 'simulation',
      statusCode: '200',
      transactionStatus: 'refund',
      refundKey: params.refundKey,
      raw: {
        status_code: '200',
        status_message: 'Success, refund is approved (Simulation Mode)',
        refund_key: params.refundKey,
        order_id: params.orderId,
        refund_amount: `${Math.round(params.amount)}.00`,
        transaction_status: 'refund',
        reason: params.reason,
      },
    };
  }

  const authHeader = `Basic ${Buffer.from(`${serverKey}:`).toString('base64')}`;
  const res = await fetch(`${getMidtransBaseUrl()}/v2/${encodeURIComponent(params.orderId)}/refund`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: authHeader,
    },
    body: JSON.stringify({
      refund_key: params.refundKey,
      amount: Math.round(params.amount),
      reason: params.reason,
    }),
    signal: AbortSignal.timeout(10000),
  });

  const payload = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok || (payload.status_code && !String(payload.status_code).startsWith('2'))) {
    throw new Error(payload.status_message || `Midtrans refund HTTP ${res.status}`);
  }

  return {
    mode: 'live_sandbox',
    statusCode: String(payload.status_code || '200'),
    transactionStatus: String(payload.transaction_status || 'refund'),
    refundKey: String(payload.refund_key || params.refundKey),
    raw: payload,
  };
}

export async function cancelMidtransGateway(orderId: string): Promise<{
  mode: 'live_sandbox' | 'simulation';
  transactionStatus: string;
}> {
  const serverKey = getMidtransServerKey();
  if (!serverKey) {
    return {
      mode: 'simulation',
      transactionStatus: 'cancel',
    };
  }

  const authHeader = `Basic ${Buffer.from(`${serverKey}:`).toString('base64')}`;
  try {
    const res = await fetch(`${getMidtransBaseUrl()}/v2/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: authHeader,
      },
      signal: AbortSignal.timeout(10000),
    });
    const payload = (await res.json().catch(() => ({}))) as Record<string, any>;
    return {
      mode: 'live_sandbox',
      transactionStatus: String(payload.transaction_status || 'cancel').toLowerCase(),
    };
  } catch {
    return {
      mode: 'live_sandbox',
      transactionStatus: 'cancel',
    };
  }
}

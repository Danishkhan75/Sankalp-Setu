import { createHmac, timingSafeEqual } from 'node:crypto';
import { getRequiredServerEnv } from '../config/serverEnv.ts';

const RAZORPAY_API = 'https://api.razorpay.com/v1';

export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
  status: string;
}

export interface RazorpayQrCode {
  id: string;
  image_url: string;
  payment_amount: number;
  status: string;
  close_by: number;
}

export interface RazorpayPayment {
  id: string;
  amount: number;
  currency: string;
  status: string;
  captured: boolean;
  order_id: string | null;
}

interface RazorpayPaymentCollection {
  items: RazorpayPayment[];
}

function getCredentials() {
  return {
    keyId: getRequiredServerEnv('RAZORPAY_KEY_ID'),
    keySecret: getRequiredServerEnv('RAZORPAY_KEY_SECRET'),
  };
}

async function razorpayRequest<T>(
  path: string,
  method: 'GET' | 'POST',
  body?: Record<string, unknown>
): Promise<T> {
  const { keyId, keySecret } = getCredentials();
  const response = await fetch(`${RAZORPAY_API}${path}`, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  let responseBody: any;
  try {
    responseBody = await response.json();
  } catch {
    throw new Error('Razorpay returned an unreadable response.');
  }
  if (!response.ok) {
    const message = String(responseBody?.error?.description || 'Razorpay payment request failed.');
    throw new Error(message.slice(0, 300));
  }
  return responseBody as T;
}

export function getRazorpayKeyId(): string {
  return getCredentials().keyId;
}

export function getRazorpayMode(): 'razorpay_test' | 'razorpay_live' {
  return getCredentials().keyId.startsWith('rzp_live_')
    ? 'razorpay_live'
    : 'razorpay_test';
}

export async function createRazorpayQrCode(input: {
  amountRupees: number;
  description: string;
  reference: string;
}): Promise<RazorpayQrCode> {
  const qrCode = await razorpayRequest<RazorpayQrCode>('/payments/qr_codes', 'POST', {
    type: 'upi_qr',
    name: 'SankalpSetu Donation',
    usage: 'single_use',
    fixed_amount: true,
    payment_amount: input.amountRupees * 100,
    description: input.description.slice(0, 255),
    close_by: Math.floor(Date.now() / 1000) + 60 * 60,
    notes: { donation_reference: input.reference },
  });
  const image = new URL(qrCode.image_url);
  if (
    image.protocol !== 'https:' ||
    !['rzp.io', 'razorpay.com'].some(
      (domain) => image.hostname === domain || image.hostname.endsWith(`.${domain}`)
    )
  ) {
    throw new Error('Razorpay returned an invalid QR image URL.');
  }
  return qrCode;
}

export function createRazorpayOrder(input: {
  amountRupees: number;
  receipt: string;
  description: string;
  reference: string;
}): Promise<RazorpayOrder> {
  return razorpayRequest<RazorpayOrder>('/orders', 'POST', {
    amount: input.amountRupees * 100,
    currency: 'INR',
    receipt: input.receipt.slice(0, 40),
    notes: {
      description: input.description.slice(0, 255),
      donation_reference: input.reference,
    },
  });
}

export function fetchRazorpayQrCode(id: string): Promise<RazorpayQrCode> {
  return razorpayRequest<RazorpayQrCode>(
    `/payments/qr_codes/${encodeURIComponent(id)}`,
    'GET'
  );
}

export function fetchRazorpayQrPayments(id: string): Promise<RazorpayPaymentCollection> {
  return razorpayRequest<RazorpayPaymentCollection>(
    `/payments/qr_codes/${encodeURIComponent(id)}/payments?count=100`,
    'GET'
  );
}

export function fetchRazorpayPayment(id: string): Promise<RazorpayPayment> {
  return razorpayRequest<RazorpayPayment>(
    `/payments/${encodeURIComponent(id)}`,
    'GET'
  );
}

export function verifyRazorpayCheckoutSignature(
  orderId: string,
  paymentId: string,
  signature: string
): boolean {
  const { keySecret } = getCredentials();
  const expected = createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest();
  let supplied: Buffer;
  try {
    supplied = Buffer.from(signature, 'hex');
  } catch {
    return false;
  }
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

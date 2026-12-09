import { randomUUID } from 'node:crypto';
import { authorizeRequest, getRequestUser } from '../auth.ts';
import type { UserRecord } from '../../db/users.ts';
import {
  fetchRazorpayPayment,
  fetchRazorpayQrCode,
  fetchRazorpayQrPayments,
  getRazorpayKeyId,
  verifyRazorpayCheckoutSignature,
} from '../razorpay.ts';
import {
  archiveEntityForRecycleBin,
  createAuditLogEntry,
  createPendingDonationOrder,
  getDonationByGatewayOrderId,
  listDonationsForUser,
  markDonationPaymentFailed,
  recordVerifiedDonationPayment,
  refundDonationById,
} from '../../db/repository.ts';
import { deletedDonationIds } from '../state.ts';
import { normalizeDonation } from './normalization.ts';

function requiredText(value: unknown, field: string, maxLength: number): string {
  const text = String(value ?? '').trim();
  if (!text || text.length > maxLength) {
    throw new Error(`${field} is required and must be at most ${maxLength} characters.`);
  }
  return text;
}

async function createDonationOrderForUser(
  body: Record<string, unknown>,
  user:
    | Pick<UserRecord, 'id' | 'email' | 'name' | 'role'>
    | undefined
) {
  const amount = Number(body.amount);
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 10_000_000) {
    throw new Error('Enter a valid contribution amount.');
  }
  const donorName = requiredText(body.donorName, 'Donor name', 120);
  const donorEmail = requiredText(body.donorEmail, 'Donor email', 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(donorEmail)) {
    throw new Error('Enter a valid email address.');
  }
  const donorPhone = requiredText(body.donorPhone, 'Donor phone', 32);
  const returnOption = String(body.returnOption || 'no_return');
  if (!['no_return', 'monthly', 'yearly', 'directly'].includes(returnOption)) {
    throw new Error('Select a valid return plan.');
  }
  const paymentMethod = String(body.paymentMethod || 'upi');
  if (!['upi', 'card', 'netbanking'].includes(paymentMethod)) {
    throw new Error('Select a supported payment method.');
  }
  const returnDurationMonths = Number(body.returnDurationMonths || 12);
  if (
    !Number.isInteger(returnDurationMonths) ||
    returnDurationMonths < 1 ||
    returnDurationMonths > 240
  ) {
    throw new Error('Select a valid repayment duration.');
  }
  const repaymentDay =
    returnOption === 'monthly' ? Number(body.repaymentDay) : null;
  if (
    returnOption === 'monthly' &&
    (!Number.isInteger(repaymentDay) ||
      repaymentDay === null ||
      repaymentDay < 1 ||
      repaymentDay > 28)
  ) {
    throw new Error('Select a monthly repayment day from 1 to 28.');
  }
  const campaignId = Number(body.campaignId);
  if (!Number.isSafeInteger(campaignId) || campaignId < 1) {
    throw new Error('Select a valid campaign.');
  }

  const result = await createPendingDonationOrder({
    campaignId,
    donorId: user?.id ?? null,
    donorName,
    donorEmail,
    donorPhone,
    panNumber: body.panNumber ? String(body.panNumber).trim().toUpperCase() : undefined,
    amount,
    returnOption,
    returnDurationMonths,
    repaymentDay,
    paymentMethod,
    idempotencyKey: requiredText(body.idempotencyKey || randomUUID(), 'Request key', 100),
  });

  return {
    ...result,
    donation: {
      id: result.donation.id,
      gatewayOrderId: result.donation.gatewayOrderId,
      amount: result.donation.amount,
      status: result.donation.status,
      paymentMethod: result.donation.paymentMethod,
      returnOption: result.donation.returnOption,
      returnDurationMonths: result.donation.returnDurationMonths,
      repaymentDay: result.donation.repaymentDay,
    },
    gatewayOrder: {
      gatewayOrderId: result.donation.gatewayOrderId,
      amount: result.donation.amount,
    },
    gateway: {
      ...result.gateway,
      publicKey: paymentMethod === 'upi' ? undefined : getRazorpayKeyId(),
    },
    message: 'Payment order created. It will be recorded only after the provider confirms payment.',
  };
}

export async function createDonationOrder(
  body: Record<string, unknown>,
  request: Request
) {
  return createDonationOrderForUser(body, await getRequestUser(request, 'optional'));
}

export async function createDonationOrderForAuthenticatedUser(
  body: Record<string, unknown>,
  user:
    | Pick<UserRecord, 'id' | 'email' | 'name' | 'role'>
    | undefined
) {
  return createDonationOrderForUser(body, user);
}

export async function verifyDonationPayment(body: Record<string, unknown>) {
  const orderId = requiredText(body.orderId || body.gatewayOrderId, 'Payment order', 100);
  const donation = await getDonationByGatewayOrderId(orderId);
  if (!donation) throw new Error('Payment order was not found.');
  if (donation.status === 'paid') {
    return {
      status: 'paid',
      donation: { gatewayPaymentId: donation.gatewayPaymentId },
      receiptNumber: donation.receiptNo,
      amount: donation.amount,
    };
  }
  if (donation.status !== 'pending') {
    return { status: donation.status };
  }

  if (donation.paymentMethod === 'upi') {
    const qrPayments = await fetchRazorpayQrPayments(orderId);
    const capturedPayment = qrPayments.items.find(
      (payment) =>
        payment.status === 'captured' &&
        payment.captured &&
        payment.currency === 'INR' &&
        payment.amount === donation.amount * 100
    );
    if (capturedPayment) {
      const verified = await recordVerifiedDonationPayment({
        gatewayOrderId: orderId,
        paymentId: capturedPayment.id,
        amountPaise: capturedPayment.amount,
      });
      return {
        status: 'paid',
        donation: { gatewayPaymentId: verified.donation.gatewayPaymentId },
        receiptNumber: verified.donation.receiptNo,
        amount: verified.donation.amount,
      };
    }

    const qrCode = await fetchRazorpayQrCode(orderId);
    if (['closed', 'expired'].includes(qrCode.status)) {
      await markDonationPaymentFailed(donation.id);
      return { status: 'expired' };
    }
    return { status: 'pending' };
  }

  const paymentId = requiredText(body.paymentId, 'Payment reference', 100);
  const signature = requiredText(body.signature, 'Payment signature', 256);
  if (!verifyRazorpayCheckoutSignature(orderId, paymentId, signature)) {
    throw new Error('Payment signature verification failed.');
  }
  const payment = await fetchRazorpayPayment(paymentId);
  if (
    payment.order_id !== orderId ||
    payment.currency !== 'INR' ||
    payment.amount !== donation.amount * 100
  ) {
    throw new Error('Payment details do not match this order.');
  }
  if (payment.status !== 'captured' || !payment.captured) {
    if (payment.status === 'failed') {
      await markDonationPaymentFailed(donation.id);
      return { status: 'failed' };
    }
    return { status: 'pending' };
  }
  const verified = await recordVerifiedDonationPayment({
    gatewayOrderId: orderId,
    paymentId,
    amountPaise: payment.amount,
  });
  return {
    status: 'paid',
    donation: { gatewayPaymentId: verified.donation.gatewayPaymentId },
    receiptNumber: verified.donation.receiptNo,
    amount: verified.donation.amount,
  };
}

export async function processPaymentWebhook(body: Record<string, unknown>) {
  const orderId = String(body.orderId || body.gatewayOrderId || '');
  if (!orderId) {
    return { status: 400, response: { error: 'Missing orderId' } } as const;
  }
  return {
    status: 410,
    response: {
      error: 'This client endpoint is disabled. Use the verified payment flow.',
    },
  } as const;
}

export async function listDonationHistory(email?: string | null) {
  const history = await listDonationsForUser(email?.trim() || 'all');
  return history
    .filter((donation: { id?: string | number }) => !deletedDonationIds.has(String(donation.id)))
    .map(normalizeDonation);
}

export async function deleteDonationRecord(id: string, request: Request) {
  const { user, decision } = await authorizeRequest(
    request,
    ['admin'],
    'admin:donations_refund_delete'
  );
  if (!decision.allowed) {
    return {
      status: 403,
      response: {
        error: decision.reason || 'Forbidden: Insufficient RBAC role or permission.',
        code: 'RBAC_ACCESS_DENIED',
        currentRole: decision.effectiveRole,
        allowedRoles: ['admin'],
        requiredPermission: 'admin:donations_refund_delete',
      },
    } as const;
  }
  const recycleBinEntry = await archiveEntityForRecycleBin({
    entityType: 'donation',
    entityId: id,
    label: `Donation record #${id}`,
    deletedBy: user?.name || 'Admin',
  });
  deletedDonationIds.add(id);
  await createAuditLogEntry({
    actorName: user?.name || 'Admin',
    actorRole: 'admin',
    action: 'DONATION_RECORD_DELETED',
    targetType: 'donation',
    targetId: Number(id) || 1,
    details: `Deleted donation record #${id} from platform ledger`,
  });
  return {
    status: 200,
    response: {
      deleted: true,
      recycleBinEntryId: recycleBinEntry.id,
      recycleBinLabel: recycleBinEntry.label,
    },
  } as const;
}

export async function refundDonation(id: number, request: Request) {
  const { user, decision } = await authorizeRequest(
    request,
    ['admin'],
    'admin:donations_refund_delete'
  );
  if (!decision.allowed) {
    return {
      status: 403,
      response: {
        error: decision.reason || 'Forbidden: Insufficient RBAC role or permission.',
        code: 'RBAC_ACCESS_DENIED',
        currentRole: decision.effectiveRole,
        allowedRoles: ['admin'],
        requiredPermission: 'admin:donations_refund_delete',
      },
    } as const;
  }
  const donation = await refundDonationById(id, user?.name || 'Admin');
  return { status: 200, response: { donation: normalizeDonation(donation) } } as const;
}

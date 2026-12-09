import assert from 'node:assert/strict';
import test from 'node:test';
import { processPaymentWebhook } from './services/donations.ts';
import { normalizeDonation } from './services/normalization.ts';

test('client-generated payment confirmations cannot settle donations', async () => {
  const missingOrder = await processPaymentWebhook({});
  const fabricatedSuccess = await processPaymentWebhook({
    orderId: 'order-test',
    paymentId: 'pay-fake',
    signature: 'verified_hmac_sha256_signature',
    status: 'paid',
  });

  assert.deepEqual(missingOrder, {
    status: 400,
    response: { error: 'Missing orderId' },
  });
  assert.deepEqual(fabricatedSuccess, {
    status: 410,
    response: {
      error: 'This client endpoint is disabled. Use the verified payment flow.',
    },
  });
});

test('donation normalization retains receipt and donor type fields', () => {
  const donation = normalizeDonation({
    id: 3,
    returnOption: 'no_return',
  });

  assert.equal(donation.receiptNumber, '80G-2026-1053');
  assert.equal(donation.receiptNo, '80G-2026-1053');
  assert.equal(donation.returnOption, 'no_return');
  assert.equal(donation.donorType, 'donator');
});

test('pending donations do not receive a success receipt', () => {
  const donation = normalizeDonation({
    id: 8,
    status: 'pending',
    returnOption: 'monthly',
  });

  assert.equal(donation.receiptNumber, undefined);
  assert.equal(donation.receiptNo, null);
});

import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createCanonicalInstruction,
  validatePaymentInput,
  computeEnvelopeFingerprint,
  computeCiphertextHash,
} from './payment-crypto.js';
import {
  encryptSignedInstruction,
  generateEd25519Identity,
  signInstruction,
  verifyInstruction,
} from './device-crypto.js';

describe('Phase 5 payment crypto', () => {
  it('validates payment inputs', () => {
    expect(
      validatePaymentInput({
        senderAccountId: 'sender',
        recipientAccountId: 'recipient',
        amountMinorText: '100',
        currency: 'INR',
      }),
    ).toEqual([]);
    expect(
      validatePaymentInput({
        senderAccountId: 'sender',
        recipientAccountId: 'sender',
        amountMinorText: '-1',
        currency: 'inr',
      }).length,
    ).toBeGreaterThan(0);
  });

  it('generates unique instruction IDs and secure nonces', () => {
    const first = createCanonicalInstruction({
      senderAccountId: 'sender',
      recipientAccountId: 'recipient',
      amountMinorText: '100',
      currency: 'INR',
    });
    const second = createCanonicalInstruction({
      senderAccountId: 'sender',
      recipientAccountId: 'recipient',
      amountMinorText: '100',
      currency: 'INR',
    });
    expect(first.instructionId).not.toBe(second.instructionId);
    expect(first.nonce).toHaveLength(43);
  });

  it('signs, encrypts, fingerprints, and verifies the integration', async () => {
    const identity = await generateEd25519Identity();
    const canonical = createCanonicalInstruction({
      senderAccountId: 'sender',
      recipientAccountId: 'recipient',
      amountMinorText: '100',
      currency: 'INR',
    });
    const signed = await signInstruction(canonical, 'device-1', 'key-1', identity.privateKey);
    expect(await verifyInstruction(signed, identity.publicKey)).toBe(true);

    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const envelope = await encryptSignedInstruction(
      signed,
      rsa.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      'rsa-1',
    );
    const fingerprint = await computeEnvelopeFingerprint(envelope);
    const secondFingerprint = await computeEnvelopeFingerprint(envelope);
    expect(fingerprint.value).toMatch(/^[a-f0-9]{64}$/);
    expect(fingerprint).toEqual(secondFingerprint);
    expect(await computeCiphertextHash(envelope)).toMatch(/^[a-f0-9]{64}$/);
  });
});

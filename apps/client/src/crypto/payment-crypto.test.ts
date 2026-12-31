import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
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
    expect(
      validatePaymentInput({
        senderAccountId: 'sender',
        recipientAccountId: 'recipient@bank',
        amountMinorText: '100',
        currency: 'INR',
      }),
    ).toEqual([
      {
        field: 'recipientAccountId',
        message: 'Recipient Account ID must be 1-128 letters, digits, or . _ : - characters.',
      },
    ]);
  });

  it('uses the 15-minute default TTL and propagates custom TTL values', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    try {
      const input = {
        senderAccountId: 'sender',
        recipientAccountId: 'recipient',
        amountMinorText: '100',
        currency: 'INR',
      };
      expect(Date.parse(createCanonicalInstruction(input).expiresAt)).toBe(1_700_000_900_000);
      expect(Date.parse(createCanonicalInstruction({ ...input, ttlSeconds: 75 }).expiresAt)).toBe(
        1_700_000_075_000,
      );
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('rejects invalid and over-limit TTL values', () => {
    for (const ttlSeconds of [0, -1, 1.5, 901]) {
      expect(
        validatePaymentInput({
          senderAccountId: 'sender',
          recipientAccountId: 'recipient',
          amountMinorText: '100',
          currency: 'INR',
          ttlSeconds,
        }),
      ).toHaveLength(1);
    }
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

  it('uses exact ciphertext bytes for ciphertextHash and deterministic envelope JSON for fingerprint', async () => {
    const envelope = {
      envelopeVersion: 1 as const,
      asymAlgorithm: 'RSA-OAEP-256' as const,
      symAlgorithm: 'AES-256-GCM' as const,
      rsaKeyId: 'rsa-1',
      encryptedAesKeyBase64: 'AQID',
      ivBase64: 'BAUGBwgJCgsMDQ4P',
      ciphertextBase64: 'AAECAw==',
      authTagBase64: 'EBESExQVFhcYGRobHB0eHw==',
      canonicalizationVersion: 1 as const,
    };
    const fingerprint = await computeEnvelopeFingerprint(envelope);
    expect(fingerprint.value).toBe(
      '854edf04cef8ac4f8736d5b110138442114ed1773a3db9b6cd9b89652d3dd771',
    );
    expect(await computeCiphertextHash(envelope)).toBe(
      '054edec1d0211f624fed0cbca9d4f9400b0e491c43742af2c5b0abebf0c990d8',
    );

    const changedCiphertext = { ...envelope, ciphertextBase64: 'AQIDBA==' };
    expect(await computeCiphertextHash(changedCiphertext)).not.toBe(
      await computeCiphertextHash(envelope),
    );
    expect((await computeEnvelopeFingerprint(changedCiphertext)).value).not.toBe(fingerprint.value);
    const changedMetadata = { ...envelope, rsaKeyId: 'rsa-2' };
    expect(await computeCiphertextHash(changedMetadata)).toBe(
      await computeCiphertextHash(envelope),
    );
    expect((await computeEnvelopeFingerprint(changedMetadata)).value).not.toBe(fingerprint.value);
  });
});

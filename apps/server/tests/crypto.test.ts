import { generateKeyPairSync } from 'node:crypto';
import request from 'supertest';
import type { CanonicalPaymentInstruction } from '@syncpay/shared';
import { createApp } from '../src/app.js';
import {
  canonicalizePaymentInstruction,
  ed25519Fingerprint,
  signCanonicalInstruction,
  verifyCanonicalInstruction,
  generateNonce,
} from '../src/crypto/canonical-payment-instruction.js';
import {
  decryptEnvelope,
  encryptSignedInstruction,
  computeEnvelopeFingerprint,
  validateEnvelope,
} from '../src/crypto/hybrid-envelope.js';
import { loadRsaKeyManager } from '../src/crypto/rsa-key-manager.js';

function instruction(
  overrides: Partial<CanonicalPaymentInstruction> = {},
): CanonicalPaymentInstruction {
  return {
    instructionId: 'instruction-1',
    senderAccountId: 'account-1',
    recipientAccountId: 'account-2',
    amountMinor: 1250,
    currency: 'INR',
    nonce: generateNonce(32),
    expiresAt: '2027-01-01T00:00:00.000Z',
    canonicalizationVersion: 1,
    ...overrides,
  };
}

describe('canonical Ed25519 instructions', () => {
  it('is deterministic and tamper-evident for every signed field', () => {
    const value = instruction();
    expect(canonicalizePaymentInstruction(value)).toEqual(
      canonicalizePaymentInstruction({ ...value }),
    );
    const base = canonicalizePaymentInstruction(value).toString('hex');

    expect(
      canonicalizePaymentInstruction({ ...value, instructionId: 'other' }).toString('hex'),
    ).not.toBe(base);
    expect(
      canonicalizePaymentInstruction({ ...value, senderAccountId: 'account-x' }).toString('hex'),
    ).not.toBe(base);
    expect(
      canonicalizePaymentInstruction({ ...value, recipientAccountId: 'account-x' }).toString('hex'),
    ).not.toBe(base);
    expect(
      canonicalizePaymentInstruction({ ...value, amountMinor: 1251 }).toString('hex'),
    ).not.toBe(base);
    expect(
      canonicalizePaymentInstruction({ ...value, nonce: 'a'.repeat(32) }).toString('hex'),
    ).not.toBe(base);
    expect(
      canonicalizePaymentInstruction({ ...value, expiresAt: '2027-01-01T00:00:01.000Z' }).toString(
        'hex',
      ),
    ).not.toBe(base);
  });

  it('accepts a valid Ed25519 signature and rejects invalid or modified signatures', () => {
    const pair = generateKeyPairSync('ed25519');
    const value = instruction();
    const signature = signCanonicalInstruction(value, pair.privateKey);
    expect(verifyCanonicalInstruction(value, signature, pair.publicKey)).toBe(true);
    expect(
      verifyCanonicalInstruction({ ...value, amountMinor: 1251 }, signature, pair.publicKey),
    ).toBe(false);
    expect(verifyCanonicalInstruction(value, Buffer.from(signature).fill(0), pair.publicKey)).toBe(
      false,
    );
    expect(
      ed25519Fingerprint(pair.publicKey.export({ type: 'spki', format: 'pem' }).toString()),
    ).toMatch(/^[a-f0-9]{64}$/);
  });

  it('rejects unsupported canonicalization and malformed values', () => {
    expect(() =>
      canonicalizePaymentInstruction({ ...instruction(), canonicalizationVersion: 2 as never }),
    ).toThrow('UNSUPPORTED_CANONICALIZATION_VERSION');
    expect(() => canonicalizePaymentInstruction({ ...instruction(), amountMinor: 1.5 })).toThrow(
      'INVALID_CANONICAL_INSTRUCTION',
    );
  });
});

describe('RSA-OAEP and AES-256-GCM envelope', () => {
  it('round-trips an encrypted signed payload and fingerprints the complete envelope', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const publicKey = rsa.publicKey;
    const envelope = encryptSignedInstruction(
      Buffer.from('{"signed":true}', 'utf8'),
      publicKey,
      'rsa-test-1',
    );
    const fingerprint = computeEnvelopeFingerprint(envelope);

    validateEnvelope(envelope);
    expect(fingerprint.value).toMatch(/^[a-f0-9]{64}$/);
    expect(decryptEnvelope(envelope, rsa.privateKey).toString('utf8')).toBe('{"signed":true}');
  });

  it('rejects the wrong RSA key, IV length, key format, and unsupported envelope version', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const wrong = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const envelope = encryptSignedInstruction(Buffer.from('payload'), rsa.publicKey, 'rsa-test-1');

    expect(() => decryptEnvelope(envelope, wrong.privateKey)).toThrow('AUTHENTICATION_FAILED');
    expect(() =>
      decryptEnvelope(
        { ...envelope, ivBase64: Buffer.alloc(11).toString('base64') },
        rsa.privateKey,
      ),
    ).toThrow('INVALID_IV_LENGTH');
    expect(() =>
      decryptEnvelope({ ...envelope, encryptedAesKeyBase64: 'abcd' }, rsa.privateKey),
    ).toThrow('INVALID_ENCRYPTED_KEY_FORMAT');
    expect(() => validateEnvelope({ ...envelope, envelopeVersion: 2 as never })).toThrow(
      'UNSUPPORTED_ENVELOPE_VERSION',
    );
  });

  it('rejects ciphertext, authentication-tag, and AAD metadata tampering', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const envelope = encryptSignedInstruction(Buffer.from('payload'), rsa.publicKey, 'rsa-test-1');
    const ciphertext = Buffer.from(envelope.ciphertextBase64, 'base64');
    if (ciphertext[0] === undefined) throw new Error('test setup failure');
    ciphertext[0] ^= 1;

    expect(() =>
      decryptEnvelope(
        { ...envelope, ciphertextBase64: ciphertext.toString('base64') },
        rsa.privateKey,
      ),
    ).toThrow('AUTHENTICATION_FAILED');
    const tag = Buffer.from(envelope.authTagBase64, 'base64');
    if (tag[0] === undefined) throw new Error('test setup failure');
    tag[0] ^= 1;
    expect(() =>
      decryptEnvelope({ ...envelope, authTagBase64: tag.toString('base64') }, rsa.privateKey),
    ).toThrow('AUTHENTICATION_FAILED');
    expect(() =>
      decryptEnvelope({ ...envelope, rsaKeyId: 'tampered-key' }, rsa.privateKey),
    ).toThrow();
  });

  it('does not expose private RSA or Ed25519 key material through public APIs', async () => {
    const rsaResponse = await request(createApp()).get('/api/crypto/rsa-public-key').expect(200);
    expect(JSON.stringify(rsaResponse.body)).not.toMatch(/BEGIN (RSA )?PRIVATE KEY/);
    expect(rsaResponse.body).not.toHaveProperty('privateKeyPem');
  });

  it('requires a production RSA private key, validates key pairs, and supports development key generation', () => {
    expect(() =>
      loadRsaKeyManager({
        NODE_ENV: 'production',
        PORT: 4000,
        MONGODB_URI: 'mongodb://localhost',
        REDIS_URL: 'redis://localhost',
        LOG_LEVEL: 'debug',
        SYNC_PAY_RSA_KEY_ID: 'rsa-1',
      }),
    ).toThrow('required');
    const manager = loadRsaKeyManager({
      NODE_ENV: 'development',
      PORT: 4000,
      MONGODB_URI: 'mongodb://localhost',
      REDIS_URL: 'redis://localhost',
      LOG_LEVEL: 'debug',
      SYNC_PAY_RSA_KEY_ID: 'rsa-1',
    });
    expect(manager.publicKeyPem).toContain('BEGIN PUBLIC KEY');

    const first = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const second = generateKeyPairSync('rsa', { modulusLength: 2048 });
    expect(() => loadRsaKeyManager({
      NODE_ENV: 'production', PORT: 4000, MONGODB_URI: 'mongodb://localhost',
      REDIS_URL: 'redis://localhost', LOG_LEVEL: 'debug', SYNC_PAY_RSA_KEY_ID: 'rsa-1',
      SYNC_PAY_RSA_PRIVATE_KEY_PEM: first.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      SYNC_PAY_RSA_PUBLIC_KEY_PEM: second.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    })).toThrow('does not match');
  });

  it('disables unauthenticated development device registration in production', async () => {
    await request(createApp({ NODE_ENV: 'production' }))
      .post('/api/devices/register')
      .send({})
      .expect(404);
  });
});

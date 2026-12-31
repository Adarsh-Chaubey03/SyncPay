import { generateKeyPairSync, sign } from 'node:crypto';
import request from 'supertest';
import type { CanonicalPaymentInstruction, SignedPaymentInstruction } from '@syncpay/shared';
import { createApp } from '../src/app.js';
import {
  canonicalizePaymentInstruction,
  ed25519Fingerprint,
  signCanonicalInstruction,
  verifyCanonicalInstruction,
  generateNonce,
  decodeSignedInstructionPayload,
} from '../src/crypto/canonical-payment-instruction.js';
import {
  computeCiphertextHash,
  decryptEnvelope,
  encryptSignedInstruction,
  computeEnvelopeFingerprint,
  validateEnvelope,
} from '../src/crypto/hybrid-envelope.js';
import { loadRsaKeyManager } from '../src/crypto/rsa-key-manager.js';
import { PaymentInstructionProcessor } from '../src/crypto/payment-instruction-processor.js';
import { AccountModel } from '../src/models/account.model.js';
import { DeviceModel } from '../src/models/device.model.js';
import { UserModel } from '../src/models/user.model.js';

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
    expect(() =>
      canonicalizePaymentInstruction({
        ...instruction(),
        recipientAccountId: 'recipient@bank',
      }),
    ).toThrow('INVALID_CANONICAL_INSTRUCTION');
  });

  it('validates signed instruction TTL and rejects expired instructions before persistence', async () => {
    const now = Date.now();
    const validSigned = {
      ...instruction({ expiresAt: new Date(now + 60_000).toISOString() }),
      signingDeviceId: 'device-1',
      signingKeyId: 'key-1',
      signedAt: new Date(now).toISOString(),
      signatureBase64: Buffer.from('signature').toString('base64'),
    };
    expect(() =>
      decodeSignedInstructionPayload(Buffer.from(JSON.stringify(validSigned))),
    ).not.toThrow();
    expect(() =>
      decodeSignedInstructionPayload(
        Buffer.from(
          JSON.stringify({
            ...validSigned,
            expiresAt: new Date(now + 901_000).toISOString(),
          }),
        ),
      ),
    ).toThrow('INVALID_INSTRUCTION_TTL');

    const keys = loadRsaKeyManager({
      NODE_ENV: 'development',
      PORT: 4000,
      MONGODB_URI: 'mongodb://localhost',
      REDIS_URL: 'redis://localhost',
      LOG_LEVEL: 'debug',
      SYNC_PAY_RSA_KEY_ID: 'rsa-expiry-test',
    });
    const expiredAt = new Date(now - 1_000).toISOString();
    const expired = {
      ...validSigned,
      expiresAt: expiredAt,
      signedAt: new Date(now - 61_000).toISOString(),
    };
    const envelope = encryptSignedInstruction(
      Buffer.from(JSON.stringify(expired)),
      keys.publicKey,
      keys.keyId,
    );
    const processor = new PaymentInstructionProcessor(keys);
    await expect(
      processor.process(
        envelope,
        computeEnvelopeFingerprint(envelope),
        computeCiphertextHash(envelope),
      ),
    ).rejects.toThrow('INSTRUCTION_EXPIRED');
  });

  it('hashes decoded ciphertext bytes independently from envelope metadata', () => {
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
    expect(computeCiphertextHash(envelope)).toBe(
      '054edec1d0211f624fed0cbca9d4f9400b0e491c43742af2c5b0abebf0c990d8',
    );
    expect(computeEnvelopeFingerprint(envelope).value).toBe(
      '854edf04cef8ac4f8736d5b110138442114ed1773a3db9b6cd9b89652d3dd771',
    );
    expect(computeCiphertextHash({ ...envelope, rsaKeyId: 'rsa-2' })).toBe(
      computeCiphertextHash(envelope),
    );
    expect(computeEnvelopeFingerprint({ ...envelope, rsaKeyId: 'rsa-2' }).value).not.toBe(
      computeEnvelopeFingerprint(envelope).value,
    );
    expect(computeCiphertextHash({ ...envelope, ciphertextBase64: 'AQIDBA==' })).not.toBe(
      computeCiphertextHash(envelope),
    );
  });

  it('rejects a caller-supplied ciphertext hash that does not match the envelope bytes', async () => {
    const keys = loadRsaKeyManager({
      NODE_ENV: 'development',
      PORT: 4000,
      MONGODB_URI: 'mongodb://localhost',
      REDIS_URL: 'redis://localhost',
      LOG_LEVEL: 'debug',
      SYNC_PAY_RSA_KEY_ID: 'processor-hash-test',
    });
    const envelope = encryptSignedInstruction(Buffer.from('payload'), keys.publicKey, keys.keyId);
    const processor = new PaymentInstructionProcessor(keys);
    await expect(
      processor.process(envelope, computeEnvelopeFingerprint(envelope), '0'.repeat(64)),
    ).rejects.toThrow('INVALID_CIPHERTEXT_HASH');
  });

  it('looks up registered devices under the sender owner and rejects invalid signatures', async () => {
    const senderOwnerId = 'owner-sender';
    const signingKeys = generateKeyPairSync('ed25519');
    const otherKeys = generateKeyPairSync('ed25519');
    const signingPublicPem = signingKeys.publicKey
      .export({ type: 'spki', format: 'pem' })
      .toString();
    const signingInstruction = instruction({
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    const signed: SignedPaymentInstruction = {
      ...signingInstruction,
      signingDeviceId: 'device-1',
      signingKeyId: 'key-1',
      signedAt: new Date().toISOString(),
      signatureBase64: sign(
        null,
        canonicalizePaymentInstruction(signingInstruction),
        signingKeys.privateKey,
      ).toString('base64'),
    };
    const invalidSignature = {
      ...signed,
      signatureBase64: sign(
        null,
        canonicalizePaymentInstruction(signingInstruction),
        otherKeys.privateKey,
      ).toString('base64'),
    };
    const rsaKeys = loadRsaKeyManager({
      NODE_ENV: 'development',
      PORT: 4000,
      MONGODB_URI: 'mongodb://localhost',
      REDIS_URL: 'redis://localhost',
      LOG_LEVEL: 'debug',
      SYNC_PAY_RSA_KEY_ID: 'processor-test-rsa',
    });
    const envelope = encryptSignedInstruction(
      Buffer.from(JSON.stringify(invalidSignature)),
      rsaKeys.publicKey,
      rsaKeys.keyId,
    );
    const senderAccount = {
      _id: 'sender-object-id',
      ownerId: senderOwnerId,
      currency: 'INR',
    };
    const recipientAccount = {
      _id: 'recipient-object-id',
      ownerId: 'owner-recipient',
      currency: 'INR',
    };
    const accountLookup = jest
      .spyOn(AccountModel, 'findOne')
      .mockImplementationOnce(() => ({ exec: async () => senderAccount }) as never)
      .mockImplementationOnce(() => ({ exec: async () => recipientAccount }) as never);
    const deviceLookup = jest.spyOn(DeviceModel, 'findOne').mockImplementation(
      () =>
        ({
          exec: async () => ({
            status: 'ACTIVE',
            publicKeyMetadata: {
              keyId: 'key-1',
              publicKeyPem: signingPublicPem,
            },
          }),
        }) as never,
    );

    try {
      const processor = new PaymentInstructionProcessor(rsaKeys);
      await expect(
        processor.process(
          envelope,
          computeEnvelopeFingerprint(envelope),
          computeCiphertextHash(envelope),
        ),
      ).rejects.toThrow('INVALID_SIGNATURE');
      expect(accountLookup).toHaveBeenCalledTimes(2);
      expect(deviceLookup).toHaveBeenCalledWith({
        deviceId: 'device-1',
        ownerId: senderOwnerId,
      });
    } finally {
      jest.restoreAllMocks();
    }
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

  it('rejects malformed registration keys before querying users', async () => {
    await request(createApp({ NODE_ENV: 'test' }))
      .post('/api/devices/register')
      .send({
        deviceId: 'device-1',
        ownerUserId: 'user-1',
        bridgeEnabled: false,
        publicKeyPem: 'not-an-ed25519-key',
        keyId: 'key-1',
      })
      .expect(400);
  });

  it('registers a development device public key and returns only public metadata', async () => {
    const ed25519 = generateKeyPairSync('ed25519');
    const publicKeyPem = ed25519.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const userLookup = jest.spyOn(UserModel, 'findOne').mockReturnValue({
      exec: async () => ({ _id: 'user-object-id' }),
    } as never);
    const deviceUpsert = jest.spyOn(DeviceModel, 'findOneAndUpdate').mockReturnValue({
      exec: async () => ({
        deviceId: 'device-1',
        status: 'ACTIVE',
        bridgeEnabled: false,
        publicKeyMetadata: { registeredAt: new Date() },
      }),
    } as never);
    try {
      const response = await request(createApp({ NODE_ENV: 'test' }))
        .post('/api/devices/register')
        .send({
          deviceId: 'device-1',
          ownerUserId: 'user-1',
          bridgeEnabled: false,
          publicKeyPem,
          keyId: 'key-1',
        })
        .expect(201);
      expect(userLookup).toHaveBeenCalledWith({ userId: 'user-1' });
      expect(deviceUpsert).toHaveBeenCalledWith(
        { deviceId: 'device-1', ownerId: 'user-object-id' },
        expect.objectContaining({
          $set: expect.objectContaining({
            publicKeyMetadata: expect.objectContaining({ publicKeyPem: publicKeyPem.trim() }),
          }),
        }),
        expect.objectContaining({ upsert: true }),
      );
      expect(JSON.stringify(response.body)).not.toContain('privateKey');
      expect(response.body.deviceId).toBe('device-1');
    } finally {
      jest.restoreAllMocks();
    }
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
    expect(() =>
      loadRsaKeyManager({
        NODE_ENV: 'production',
        PORT: 4000,
        MONGODB_URI: 'mongodb://localhost',
        REDIS_URL: 'redis://localhost',
        LOG_LEVEL: 'debug',
        SYNC_PAY_RSA_KEY_ID: 'rsa-1',
        SYNC_PAY_RSA_PRIVATE_KEY_PEM: first.privateKey
          .export({ type: 'pkcs8', format: 'pem' })
          .toString(),
        SYNC_PAY_RSA_PUBLIC_KEY_PEM: second.publicKey
          .export({ type: 'spki', format: 'pem' })
          .toString(),
      }),
    ).toThrow('does not match');
  });

  it('disables unauthenticated development device registration in production', async () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    await request(
      createApp({
        NODE_ENV: 'production',
        SYNC_PAY_RSA_KEY_ID: 'production-test-rsa',
        SYNC_PAY_RSA_PRIVATE_KEY_PEM: rsa.privateKey
          .export({ type: 'pkcs8', format: 'pem' })
          .toString(),
        SYNC_PAY_RSA_PUBLIC_KEY_PEM: rsa.publicKey
          .export({ type: 'spki', format: 'pem' })
          .toString(),
      }),
    )
      .post('/api/devices/register')
      .send({})
      .expect(404);
  });
});

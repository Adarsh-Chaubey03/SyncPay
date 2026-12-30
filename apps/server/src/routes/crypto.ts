import { createPublicKey, createHash } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { EncryptedEnvelope, EnvelopeFingerprint } from '@syncpay/shared';
import { DeviceModel } from '../models/device.model.js';
import { UserModel } from '../models/user.model.js';
import type { RsaKeyManager } from '../crypto/rsa-key-manager.js';
import type { ServerEnvironment } from '../config/env.js';
import { computeEnvelopeFingerprint } from '../crypto/hybrid-envelope.js';
import { PaymentInstructionProcessor } from '../crypto/payment-instruction-processor.js';

const registerDeviceSchema = z.object({
  deviceId: z.string().trim().min(1).max(128),
  ownerUserId: z.string().trim().min(1),
  bridgeEnabled: z.boolean(),
  publicKeyPem: z.string().trim().min(1).max(16_384),
  keyId: z.string().trim().min(1).max(128),
});

const envelopeSchema = z.object({
  envelopeVersion: z.literal(1),
  asymAlgorithm: z.literal('RSA-OAEP-256'),
  symAlgorithm: z.literal('AES-256-GCM'),
  rsaKeyId: z.string().min(1).max(128),
  encryptedAesKeyBase64: z.string().min(1),
  ivBase64: z.string().min(1),
  ciphertextBase64: z.string().min(1).max(87_400),
  authTagBase64: z.string().min(1),
  canonicalizationVersion: z.literal(1),
});

const submitSchema = z.object({
  envelope: envelopeSchema,
  fingerprint: z.object({
    algorithm: z.literal('SHA-256'),
    value: z.string().regex(/^[a-fA-F0-9]{64}$/),
  }),
});

export function createCryptoRouter(rsaKeys: RsaKeyManager, env: ServerEnvironment) {
  const router = Router();
  const processor = new PaymentInstructionProcessor(rsaKeys);

  router.get('/api/crypto/rsa-public-key', (_request, response) => {
    response.status(200).json({
      keyId: rsaKeys.keyId,
      publicKeyPem: rsaKeys.publicKeyPem,
      algorithm: 'RSA-OAEP-256',
    });
  });

  router.post('/api/devices/register', async (request, response, next) => {
    if (env.NODE_ENV === 'production') {
      response.status(404).json({ error: 'Not found' });
      return;
    }
    try {
      const parsed = registerDeviceSchema.parse(request.body);
      const user = await UserModel.findOne({ userId: parsed.ownerUserId }).exec();
      if (!user) {
        response.status(404).json({ error: 'User not found' });
        return;
      }
      let publicKey;
      try {
        publicKey = createPublicKey(parsed.publicKeyPem);
      } catch {
        response.status(400).json({ error: 'Invalid Ed25519 public key' });
        return;
      }
      if (publicKey.asymmetricKeyType !== 'ed25519') {
        response.status(400).json({ error: 'Invalid Ed25519 public key' });
        return;
      }
      const fingerprint = createHash('sha256').update(parsed.publicKeyPem, 'utf8').digest('hex');
      const device = await DeviceModel.findOneAndUpdate(
        { deviceId: parsed.deviceId, ownerId: user._id },
        {
          $set: {
            status: 'ACTIVE',
            bridgeEnabled: parsed.bridgeEnabled,
            publicKeyMetadata: {
              algorithm: 'Ed25519',
              keyId: parsed.keyId,
              fingerprint,
              publicKeyPem: parsed.publicKeyPem,
              registeredAt: new Date(),
            },
          },
          $setOnInsert: { deviceId: parsed.deviceId, ownerId: user._id },
        },
        { upsert: true, new: true, runValidators: true },
      ).exec();
      response.status(201).json({
        deviceId: device.deviceId,
        ownerUserId: parsed.ownerUserId,
        status: device.status,
        bridgeEnabled: device.bridgeEnabled,
        publicKeyMetadata: device.publicKeyMetadata
          ? {
              algorithm: 'Ed25519',
              keyId: parsed.keyId,
              fingerprint,
              registeredAt: device.publicKeyMetadata.registeredAt,
            }
          : undefined,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/api/payments/process', async (request, response, next) => {
    try {
      const parsed = submitSchema.parse(request.body);
      const envelope = parsed.envelope as EncryptedEnvelope;
      const suppliedFingerprint = parsed.fingerprint as EnvelopeFingerprint;
      const calculated = computeEnvelopeFingerprint(envelope);
      if (
        suppliedFingerprint.value.toLowerCase() !== calculated.value ||
        envelope.rsaKeyId !== rsaKeys.keyId
      ) {
        response.status(422).json({ error: 'Invalid encrypted envelope fingerprint or RSA key' });
        return;
      }
      const result = await processor.process(envelope, suppliedFingerprint);
      response.status(202).json({
        instructionId: result.instruction.instructionId,
        status: 'ENCRYPTED',
        envelopeFingerprint: result.envelopeFingerprint,
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        response
          .status(400)
          .json({ error: 'Invalid payment instruction payload', issues: error.issues });
        return;
      }
      if (error instanceof Error) {
        const safeCodes = new Set([
          'UNSUPPORTED_ENVELOPE_VERSION',
          'UNSUPPORTED_ASYMMETRIC_ALGORITHM',
          'UNSUPPORTED_SYMMETRIC_ALGORITHM',
          'UNSUPPORTED_CANONICALIZATION_VERSION',
          'INVALID_FINGERPRINT',
          'INVALID_RSA_KEY_ID',
          'INVALID_IV_LENGTH',
          'INVALID_AUTH_TAG_LENGTH',
          'INVALID_ENCRYPTED_KEY_FORMAT',
          'INVALID_CIPHERTEXT_LENGTH',
          'INVALID_ENVELOPE_BASE64',
          'UNKNOWN_RSA_KEY',
          'INSTRUCTION_EXPIRED',
          'UNKNOWN_SIGNING_DEVICE',
          'REVOKED_SIGNING_DEVICE',
          'SIGNING_KEY_NOT_REGISTERED',
          'UNKNOWN_SIGNING_KEY',
          'UNKNOWN_ACCOUNT',
          'DEVICE_OWNER_MISMATCH',
          'CURRENCY_MISMATCH',
          'INVALID_SIGNATURE',
          'INVALID_SIGNED_INSTRUCTION',
          'INVALID_CANONICAL_INSTRUCTION',
          'INVALID_CANONICAL_FIELD',
          'INVALID_CANONICAL_EXPIRY',
          'INVALID_SIGNING_TIMESTAMP',
          'DUPLICATE_NONCE_OR_INSTRUCTION',
          'AUTHENTICATION_FAILED',
          'PAYLOAD_TOO_LARGE',
        ]);
        if (safeCodes.has(error.message)) {
          response.status(error.message === 'DUPLICATE_NONCE_OR_INSTRUCTION' ? 409 : 422).json({
            error: error.message,
          });
          return;
        }
      }
      next(error);
    }
  });

  return router;
}

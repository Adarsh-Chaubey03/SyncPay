import { createPublicKey, createHash } from 'node:crypto';
import mongoose from 'mongoose';
import type {
  EncryptedEnvelope,
  EnvelopeFingerprint,
  SignedPaymentInstruction,
} from '@syncpay/shared';
import { AccountModel } from '../models/account.model.js';
import { DeviceModel } from '../models/device.model.js';
import { MeshPacketModel } from '../models/mesh-packet.model.js';
import { PaymentInstructionModel } from '../models/payment-instruction.model.js';
import {
  decodeSignedInstructionPayload,
  verifyCanonicalInstruction,
} from './canonical-payment-instruction.js';
import {
  computeEnvelopeFingerprint,
  decryptEnvelope,
  validateEnvelope,
} from './hybrid-envelope.js';
import type { RsaKeyManager } from './rsa-key-manager.js';

export type VerifiedPaymentInstruction = {
  instruction: SignedPaymentInstruction;
  envelopeFingerprint: EnvelopeFingerprint;
};

export class PaymentInstructionProcessor {
  constructor(private readonly rsaKeys: RsaKeyManager) {}

  async process(
    envelope: EncryptedEnvelope,
    fingerprint: EnvelopeFingerprint,
  ): Promise<VerifiedPaymentInstruction> {
    validateEnvelope(envelope);
    if (fingerprint.algorithm !== 'SHA-256') throw new Error('UNSUPPORTED_FINGERPRINT_ALGORITHM');
    if (!/^[a-fA-F0-9]{64}$/.test(fingerprint.value)) throw new Error('INVALID_FINGERPRINT');
    if (envelope.rsaKeyId !== this.rsaKeys.keyId) throw new Error('UNKNOWN_RSA_KEY');
    const calculatedFingerprint = computeEnvelopeFingerprint(envelope);
    if (calculatedFingerprint.value.toLowerCase() !== fingerprint.value.toLowerCase()) {
      throw new Error('INVALID_FINGERPRINT');
    }

    const decrypted = decryptEnvelope(envelope, this.rsaKeys.privateKey);
    const instruction = decodeSignedInstructionPayload(decrypted);

    if (new Date(instruction.expiresAt).getTime() <= Date.now()) {
      throw new Error('INSTRUCTION_EXPIRED');
    }
    if (instruction.signatureBase64.length > 256) throw new Error('INVALID_SIGNATURE');

    const senderAccount = await AccountModel.findOne({
      accountId: instruction.senderAccountId,
    }).exec();
    const recipientAccount = await AccountModel.findOne({
      accountId: instruction.recipientAccountId,
    }).exec();
    if (!senderAccount || !recipientAccount) throw new Error('UNKNOWN_ACCOUNT');

    const device = await DeviceModel.findOne({
      deviceId: instruction.signingDeviceId,
      ownerId: senderAccount.ownerId,
    }).exec();
    if (!device) throw new Error('UNKNOWN_SIGNING_DEVICE');
    if (device.status !== 'ACTIVE') throw new Error('REVOKED_SIGNING_DEVICE');
    if (!device.publicKeyMetadata) throw new Error('SIGNING_KEY_NOT_REGISTERED');
    if (device.publicKeyMetadata.keyId !== instruction.signingKeyId) {
      throw new Error('UNKNOWN_SIGNING_KEY');
    }
    if (
      senderAccount.currency !== instruction.currency ||
      recipientAccount.currency !== instruction.currency
    ) {
      throw new Error('CURRENCY_MISMATCH');
    }

    const edPublicKey = createPublicKey(device.publicKeyMetadata.publicKeyPem);
    if (edPublicKey.asymmetricKeyType !== 'ed25519') throw new Error('INVALID_SIGNING_PUBLIC_KEY');
    const signature = Buffer.from(instruction.signatureBase64, 'base64');
    if (!verifyCanonicalInstruction(instruction, signature, edPublicKey)) {
      throw new Error('INVALID_SIGNATURE');
    }

    const ciphertextHash = createHash('sha256')
      .update(
        JSON.stringify({
          envelopeVersion: envelope.envelopeVersion,
          asymAlgorithm: envelope.asymAlgorithm,
          symAlgorithm: envelope.symAlgorithm,
          rsaKeyId: envelope.rsaKeyId,
          encryptedAesKeyBase64: envelope.encryptedAesKeyBase64,
          ivBase64: envelope.ivBase64,
          ciphertextBase64: envelope.ciphertextBase64,
          authTagBase64: envelope.authTagBase64,
          canonicalizationVersion: envelope.canonicalizationVersion,
        }),
        'utf8',
      )
      .digest('hex');

    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const paymentInstruction = new PaymentInstructionModel({
          instructionId: instruction.instructionId,
          senderAccountId: senderAccount._id,
          recipientAccountId: recipientAccount._id,
          amountMinor: instruction.amountMinor,
          currency: instruction.currency,
          nonce: instruction.nonce,
          status: 'ENCRYPTED',
          expiresAt: new Date(instruction.expiresAt),
          signing: {
            signingDeviceId: instruction.signingDeviceId,
            signature: instruction.signatureBase64,
            signedAt: new Date(instruction.signedAt),
            signingKeyId: instruction.signingKeyId,
            canonicalizationVersion: instruction.canonicalizationVersion,
          },
        });
        await paymentInstruction.save({ session });

        const packet = new MeshPacketModel({
          packetId: `packet-${instruction.instructionId}`,
          instructionId: paymentInstruction._id,
          ciphertextHash,
          encryptedEnvelope: envelope,
          envelopeFingerprint: fingerprint,
          hopCount: 0,
          ttlRemaining: 3,
          status: 'INJECTED',
        });
        await packet.save({ session });
      });
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
        throw new Error('DUPLICATE_NONCE_OR_INSTRUCTION');
      }
      throw error;
    } finally {
      await session.endSession();
    }

    return { instruction, envelopeFingerprint: fingerprint };
  }
}

import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import type {
  BridgePacketUploadItem,
  BridgePacketUploadResult,
  BridgeUpload,
} from '@syncpay/shared';
import { PaymentInstructionProcessor } from '../crypto/payment-instruction-processor.js';
import { BridgeUploadModel } from '../models/bridge-upload.model.js';
import { AccountModel } from '../models/account.model.js';
import { IdempotencyRecordModel } from '../models/idempotency-record.model.js';
import { MeshPacketModel } from '../models/mesh-packet.model.js';
import { PaymentInstructionModel } from '../models/payment-instruction.model.js';
import { TransactionModel } from '../models/transaction.model.js';
import { RedisCoordinator } from './redis-coordinator.js';
import type { RsaKeyManager } from '../crypto/rsa-key-manager.js';
import { DeviceModel } from '../models/device.model.js';

type BridgeIngestionDependencies = {
  rsaKeys: RsaKeyManager;
  redis: RedisCoordinator;
  processor?: Pick<PaymentInstructionProcessor, 'process'>;
};

const PERMANENT_CODES = new Set([
  'UNSUPPORTED_ENVELOPE_VERSION',
  'UNSUPPORTED_ASYMMETRIC_ALGORITHM',
  'UNSUPPORTED_SYMMETRIC_ALGORITHM',
  'UNSUPPORTED_CANONICALIZATION_VERSION',
  'INVALID_RSA_KEY_ID',
  'INVALID_IV_LENGTH',
  'INVALID_AUTH_TAG_LENGTH',
  'INVALID_ENCRYPTED_KEY_FORMAT',
  'INVALID_CIPHERTEXT_LENGTH',
  'INVALID_ENVELOPE_BASE64',
  'INVALID_FINGERPRINT',
  'INVALID_CIPHERTEXT_HASH',
  'UNKNOWN_RSA_KEY',
  'AUTHENTICATION_FAILED',
  'INSTRUCTION_EXPIRED',
  'INVALID_SIGNATURE',
  'INVALID_SIGNED_INSTRUCTION',
  'INVALID_CANONICAL_INSTRUCTION',
  'INVALID_CANONICAL_FIELD',
  'INVALID_CANONICAL_EXPIRY',
  'INVALID_SIGNING_TIMESTAMP',
  'INVALID_INSTRUCTION_TTL',
  'UNKNOWN_SIGNING_DEVICE',
  'REVOKED_SIGNING_DEVICE',
  'SIGNING_KEY_NOT_REGISTERED',
  'UNKNOWN_SIGNING_KEY',
  'UNKNOWN_ACCOUNT',
  'DEVICE_OWNER_MISMATCH',
  'CURRENCY_MISMATCH',
  'SELF_TRANSFER',
  'DUPLICATE_NONCE_OR_INSTRUCTION',
]);

export class BridgeIngestionService {
  private readonly processor: PaymentInstructionProcessor;

  constructor(private readonly dependencies: BridgeIngestionDependencies) {
    this.processor = dependencies.processor as PaymentInstructionProcessor
      ?? new PaymentInstructionProcessor(dependencies.rsaKeys);
  }

  async submit(
    bridgeDeviceId: string,
    bridgeDeviceObjectId: string,
    uploadId: string,
    packets: BridgePacketUploadItem[],
  ): Promise<{ upload: BridgeUpload; duplicateUpload: boolean }> {
    const existing = await BridgeUploadModel.findOne({ uploadId }).exec();
    if (existing) {
      if (existing.bridgeDeviceId.toString() !== bridgeDeviceObjectId) {
        throw new Error('UPLOAD_ID_CONFLICT');
      }
      if (existing.packetIds.length !== packets.length || existing.packetResults.length > 0) {
        const packetIds = await MeshPacketModel.find({
          packetId: { $in: packets.map((packet) => packet.packetId) },
        })
          .select('packetId')
          .exec();
        if (
          packetIds.length !== packets.length ||
          packets.some((packet) => !packetIds.some((stored) => stored.packetId === packet.packetId))
        ) {
          throw new Error('UPLOAD_ID_CONFLICT');
        }
      }
      return { upload: this.publicUpload(existing, bridgeDeviceId), duplicateUpload: true };
    }

    const packetDocs = await MeshPacketModel.find({
      packetId: { $in: packets.map((packet) => packet.packetId) },
    }).exec();
    if (packetDocs.length !== packets.length) throw new Error('MESH_PACKET_NOT_FOUND');

    for (const packet of packets) {
      const stored = packetDocs.find((candidate) => candidate.packetId === packet.packetId);
      if (!stored) throw new Error('MESH_PACKET_NOT_FOUND');
      if (stored.instructionId.toString() !== packet.instructionId) {
        throw new Error('PAYMENT_INSTRUCTION_REFERENCE_INVALID');
      }
      if (stored.ciphertextHash.toLowerCase() !== packet.ciphertextHash.toLowerCase()) {
        throw new Error('MESH_PACKET_FINGERPRINT_INVALID');
      }
      if (stored.status === 'TTL_EXPIRED') throw new Error('MESH_PACKET_EXPIRED');
    }

    const upload = await BridgeUploadModel.create({
      uploadId,
      bridgeDeviceId: bridgeDeviceObjectId,
      packetIds: packetDocs.map((packet) => packet._id),
      status: 'PROCESSING',
      packetResults: packets.map((packet) => ({
        packetId: packet.packetId,
        instructionId: packet.instructionId,
        status: 'PENDING',
      })),
    });

    await MeshPacketModel.updateMany(
      { _id: { $in: packetDocs.map((packet) => packet._id) } },
      { $set: { status: 'UPLOAD_PENDING', updatedAt: new Date() } },
    ).exec();

    const results: BridgePacketUploadResult[] = [];
    for (const packet of packets) {
      try {
        results.push(await this.processPacket(upload._id.toString(), packet));
      } catch {
        results.push({
          packetId: packet.packetId,
          instructionId: packet.instructionId,
          status: 'RETRYABLE',
          failureCode: 'PROCESSING_RETRYABLE',
        });
      }
    }

    const completed = results.every((result) => result.status !== 'RETRYABLE');
    upload.status = completed ? 'COMPLETED' : 'FAILED';
    upload.set(
      'packetResults',
      await Promise.all(
        results.map(async (result) => {
          const transaction = result.transactionId
            ? await TransactionModel.findOne({ transactionId: result.transactionId }).exec()
            : undefined;
          return {
            packetId: result.packetId,
            instructionId: result.instructionId,
            status: result.status,
            failureCode: result.failureCode,
            transactionId: transaction?._id,
          };
        }),
      ),
    );
    upload.completedAt = completed ? new Date() : undefined;
    upload.failureCode = completed ? undefined : 'PROCESSING_RETRYABLE';
    await upload.save();

    await MeshPacketModel.updateMany(
      { _id: { $in: packetDocs.map((packet) => packet._id) } },
      {
        $set: {
          status: completed ? 'UPLOAD_ACKNOWLEDGED' : 'UPLOAD_FAILED',
          updatedAt: new Date(),
        },
      },
    ).exec();

    return { upload: this.publicUpload(upload, bridgeDeviceId), duplicateUpload: false };
  }

  async getUpload(uploadId: string): Promise<BridgeUpload | undefined> {
    const upload = await BridgeUploadModel.findOne({ uploadId }).exec();
    if (!upload) return undefined;
    const device = await DeviceModel.findById(upload.bridgeDeviceId).exec();
    return this.publicUpload(upload, device?.deviceId);
  }

  private async processPacket(
    uploadObjectId: string,
    packet: BridgePacketUploadItem,
  ): Promise<BridgePacketUploadResult> {
    const existingInstruction = await PaymentInstructionModel.findOne({
      instructionId: packet.instructionId,
    }).exec();
    const existingTransaction = await TransactionModel.findOne({
      $or: [{ instructionId: existingInstruction?._id }, { ciphertextHash: packet.ciphertextHash }],
    }).exec();
    if (existingTransaction) {
      return {
        packetId: packet.packetId,
        instructionId: packet.instructionId,
        status: existingTransaction.status === 'REJECTED' ? 'REJECTED' : 'DUPLICATE',
        failureCode: existingTransaction.failureCode ?? undefined,
        transactionId: existingTransaction.transactionId,
      };
    }

    const idempotencyDoc = await IdempotencyRecordModel.findOneAndUpdate(
      { key: packet.ciphertextHash.toLowerCase() },
      {
        $setOnInsert: {
          key: packet.ciphertextHash.toLowerCase(),
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      },
      { upsert: true, new: true },
    ).exec();
    if (idempotencyDoc?.status === 'COMPLETED') {
      const transaction = idempotencyDoc.transactionId
        ? await TransactionModel.findById(idempotencyDoc.transactionId).exec()
        : undefined;
      return {
        packetId: packet.packetId,
        instructionId: packet.instructionId,
        status: transaction?.status === 'REJECTED' || idempotencyDoc.lastErrorCode
          ? 'REJECTED'
          : 'DUPLICATE',
        failureCode: transaction?.failureCode ?? idempotencyDoc.lastErrorCode ?? undefined,
        transactionId: transaction?.transactionId,
      };
    }

    const redisOwner = randomUUID();
    const lockKey = `syncpay:instruction:${packet.instructionId}`;
    const lockResult = await this.dependencies.redis.acquire(lockKey, redisOwner);
    // Redis contention and unavailability both fall back to MongoDB's unique indexes and
    // transaction isolation. The lock is an optimization, never a correctness boundary.

    try {
      let verified;
      try {
        verified = await this.processor.process(
          packet.encryptedEnvelope,
          packet.envelopeFingerprint,
          packet.ciphertextHash,
        );
      } catch (error) {
        if (error instanceof Error && PERMANENT_CODES.has(error.message)) {
          await this.createRejectedOrRecordedOutcome(
            packet,
            packet.ciphertextHash,
            error.message,
          );
          return {
            packetId: packet.packetId,
            instructionId: packet.instructionId,
            status: 'REJECTED',
            failureCode: error.message,
          };
        }
        throw error;
      }

      const instruction = await PaymentInstructionModel.findOne({
        instructionId: verified.instruction.instructionId,
      }).exec();
      if (!instruction) throw new Error('PAYMENT_INSTRUCTION_NOT_FOUND');

      return await this.settleInstruction(packet, uploadObjectId, instruction);
    } finally {
      if (lockResult === 'ACQUIRED') {
        await this.dependencies.redis.release(lockKey, redisOwner);
      }
    }
  }

  private async settleInstruction(
    packet: BridgePacketUploadItem,
    uploadObjectId: string,
    instruction: NonNullable<Awaited<ReturnType<typeof PaymentInstructionModel.findOne>>>,
  ): Promise<BridgePacketUploadResult> {
    const session = await mongoose.startSession();
    try {
      let outcome: BridgePacketUploadResult | undefined;
      await session.withTransaction(async () => {
        const existing = await TransactionModel.findOne({
          instructionId: instruction._id,
        }).session(session);
        if (existing) {
          outcome = {
            packetId: packet.packetId,
            instructionId: packet.instructionId,
            status: 'DUPLICATE',
            transactionId: existing.transactionId,
          };
          return;
        }

        const sender = await AccountModel.findById(instruction.senderAccountId).session(session);
        const recipient = await AccountModel.findById(instruction.recipientAccountId).session(
          session,
        );
        let failureCode: string | undefined;
        if (!sender || !recipient) failureCode = 'UNKNOWN_ACCOUNT';
        else if (sender.status !== 'ACTIVE') failureCode = 'INACTIVE_SENDER';
        else if (recipient.status !== 'ACTIVE') failureCode = 'INACTIVE_RECIPIENT';
        else if (
          sender.currency !== instruction.currency ||
          recipient.currency !== instruction.currency
        ) {
          failureCode = 'CURRENCY_MISMATCH';
        } else if (sender.balanceMinor < instruction.amountMinor) {
          failureCode = 'INSUFFICIENT_BALANCE';
        }

        if (failureCode) {
          const transactionId = `txn-${randomUUID()}`;
          const rejected = await TransactionModel.create(
            [
              {
                transactionId,
                instructionId: instruction._id,
                senderAccountId: instruction.senderAccountId,
                recipientAccountId: instruction.recipientAccountId,
                bridgeUploadId: uploadObjectId,
                amountMinor: instruction.amountMinor,
                currency: instruction.currency,
                ciphertextHash: packet.ciphertextHash,
                status: 'REJECTED',
                failureCode,
                rejectedAt: new Date(),
              },
            ],
            { session },
          );
          await IdempotencyRecordModel.findOneAndUpdate(
            { key: packet.ciphertextHash },
            {
              $set: {
                instructionId: instruction._id,
                status: 'COMPLETED',
                transactionId: rejected[0]!._id,
              },
            },
            { session, upsert: true },
          ).exec();
          outcome = {
            packetId: packet.packetId,
            instructionId: packet.instructionId,
            status: 'REJECTED',
            failureCode,
            transactionId,
          };
          return;
        }

        const debit = await AccountModel.updateOne(
          {
            _id: sender!._id,
            status: 'ACTIVE',
            currency: instruction.currency,
            balanceMinor: { $gte: instruction.amountMinor },
          },
          { $inc: { balanceMinor: -instruction.amountMinor } },
          { session, runValidators: true },
        ).exec();
        if (debit.modifiedCount !== 1) throw new Error('SETTLEMENT_CONDITIONAL_UPDATE_FAILED');

        const credit = await AccountModel.updateOne(
          {
            _id: recipient!._id,
            status: 'ACTIVE',
            currency: instruction.currency,
          },
          { $inc: { balanceMinor: instruction.amountMinor } },
          { session, runValidators: true },
        ).exec();
        if (credit.modifiedCount !== 1) throw new Error('SETTLEMENT_CONDITIONAL_UPDATE_FAILED');

        const settled = await TransactionModel.create(
          [
            {
              transactionId: `txn-${randomUUID()}`,
              instructionId: instruction._id,
              senderAccountId: instruction.senderAccountId,
              recipientAccountId: instruction.recipientAccountId,
              bridgeUploadId: uploadObjectId,
              amountMinor: instruction.amountMinor,
              currency: instruction.currency,
              ciphertextHash: packet.ciphertextHash,
              status: 'SETTLED',
              settledAt: new Date(),
            },
          ],
          { session },
        );
        await IdempotencyRecordModel.findOneAndUpdate(
          { key: packet.ciphertextHash },
          {
            $set: {
              instructionId: instruction._id,
              status: 'COMPLETED',
              transactionId: settled[0]!._id,
            },
          },
          { session, upsert: true },
        ).exec();
        outcome = {
          packetId: packet.packetId,
          instructionId: packet.instructionId,
          status: 'ACCEPTED',
          transactionId: settled[0]!.transactionId,
        };
      });
      if (!outcome) throw new Error('SETTLEMENT_OUTCOME_MISSING');
      return outcome;
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
        const existing = await TransactionModel.findOne({ instructionId: instruction._id }).exec();
        if (existing) {
          return {
            packetId: packet.packetId,
            instructionId: packet.instructionId,
            status: 'DUPLICATE',
            transactionId: existing.transactionId,
          };
        }
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  private async createRejectedOrRecordedOutcome(
    packet: BridgePacketUploadItem,
    ciphertextHash: string,
    failureCode: string,
  ): Promise<void> {
    const instruction = await PaymentInstructionModel.findOne({
      instructionId: packet.instructionId,
    }).exec();
    await IdempotencyRecordModel.findOneAndUpdate(
      { key: ciphertextHash },
      {
        $set: {
          instructionId: instruction?._id,
          status: 'COMPLETED',
          lastErrorCode: failureCode,
        },
      },
      { upsert: true },
    ).exec();
  }

  private publicUpload(
    document: {
      uploadId: string;
      bridgeDeviceId: { toString(): string };
      packetIds: Array<{ toString(): string }>;
      status: BridgeUpload['status'];
      completedAt?: Date | null;
      failureCode?: string | null;
      packetResults: Array<{
        packetId: string;
        instructionId: string;
        status: BridgePacketUploadResult['status'];
        failureCode?: string | null;
        transactionId?: { toString(): string } | null;
      }>;
      createdAt?: Date;
    },
    bridgeDeviceId?: string,
  ): BridgeUpload {
    return {
      uploadId: document.uploadId,
      bridgeDeviceId: bridgeDeviceId ?? document.bridgeDeviceId.toString(),
      packetIds: document.packetIds.map((packetId) => packetId.toString()),
      status: document.status,
      receivedAt: (document.createdAt ?? new Date()).toISOString(),
      completedAt: document.completedAt?.toISOString(),
      failureCode: document.failureCode ?? undefined,
      packetResults: document.packetResults.map((result) => ({
        packetId: result.packetId,
        instructionId: result.instructionId,
        status: result.status,
        failureCode: result.failureCode ?? undefined,
        transactionId: result.transactionId?.toString(),
      })),
    };
  }
}

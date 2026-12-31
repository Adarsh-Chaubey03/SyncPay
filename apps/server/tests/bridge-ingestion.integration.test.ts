import { createHash } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import type { BridgePacketUploadItem, EncryptedEnvelope } from '@syncpay/shared';
import { AccountModel } from '../src/models/account.model.js';
import { BridgeUploadModel } from '../src/models/bridge-upload.model.js';
import { IdempotencyRecordModel } from '../src/models/idempotency-record.model.js';
import { MeshPacketModel } from '../src/models/mesh-packet.model.js';
import { PaymentInstructionModel } from '../src/models/payment-instruction.model.js';
import { TransactionModel } from '../src/models/transaction.model.js';
import { BridgeIngestionService } from '../src/services/bridge-ingestion-service.js';

const mongoUri = process.env.SYNC_PAY_MONGO_INTEGRATION_URI;
const integrationDescribe = mongoUri ? describe : describe.skip;

const envelope: EncryptedEnvelope = {
  envelopeVersion: 1,
  asymAlgorithm: 'RSA-OAEP-256',
  symAlgorithm: 'AES-256-GCM',
  rsaKeyId: 'integration-test-key',
  encryptedAesKeyBase64: Buffer.from('encrypted-key').toString('base64'),
  ivBase64: Buffer.alloc(12, 1).toString('base64'),
  ciphertextBase64: Buffer.from('ciphertext').toString('base64'),
  authTagBase64: Buffer.alloc(16, 2).toString('base64'),
  canonicalizationVersion: 1,
};

const fingerprint = { algorithm: 'SHA-256' as const, value: 'b'.repeat(64) };

integrationDescribe('bridge settlement MongoDB replica-set integration', () => {
  beforeAll(async () => {
    await mongoose.connect(mongoUri!, { serverSelectionTimeoutMS: 15_000 });
    await Promise.all([
      AccountModel.syncIndexes(),
      BridgeUploadModel.syncIndexes(),
      IdempotencyRecordModel.syncIndexes(),
      MeshPacketModel.syncIndexes(),
      PaymentInstructionModel.syncIndexes(),
      TransactionModel.syncIndexes(),
    ]);
  }, 30_000);

  beforeEach(async () => {
    await Promise.all([
      AccountModel.deleteMany({}),
      BridgeUploadModel.deleteMany({}),
      IdempotencyRecordModel.deleteMany({}),
      MeshPacketModel.deleteMany({}),
      PaymentInstructionModel.deleteMany({}),
      TransactionModel.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await mongoose.disconnect();
  }, 30_000);

  async function createScenario(senderBalance: number, amountMinor: number, suffix: string) {
    const sender = await AccountModel.create({
      accountId: `sender-${suffix}`,
      ownerId: new Types.ObjectId(),
      vpa: `sender-${suffix}@syncpay.test`,
      currency: 'INR',
      balanceMinor: senderBalance,
      status: 'ACTIVE',
    });
    const recipient = await AccountModel.create({
      accountId: `recipient-${suffix}`,
      ownerId: new Types.ObjectId(),
      vpa: `recipient-${suffix}@syncpay.test`,
      currency: 'INR',
      balanceMinor: 500,
      status: 'ACTIVE',
    });
    const instruction = await PaymentInstructionModel.create({
      instructionId: `instruction-${suffix}`,
      senderAccountId: sender._id,
      recipientAccountId: recipient._id,
      amountMinor,
      currency: 'INR',
      nonce: `nonce-integration-${suffix}`,
      status: 'ENCRYPTED',
      expiresAt: new Date(Date.now() + 60_000),
    });
    const ciphertextHash = createHash('sha256').update(suffix).digest('hex');
    const packetId = `packet-${suffix}`;
    await MeshPacketModel.create({
      packetId,
      instructionId: instruction._id,
      ciphertextHash,
      encryptedEnvelope: envelope,
      envelopeFingerprint: fingerprint,
      hopCount: 0,
      ttlRemaining: 3,
      status: 'INJECTED',
    });
    const packet: BridgePacketUploadItem = {
      packetId,
      instructionId: instruction.instructionId,
      ciphertextHash,
      encryptedEnvelope: envelope,
      envelopeFingerprint: fingerprint,
    };
    const processor = {
      process: jest.fn().mockResolvedValue({
        instruction: { instructionId: instruction.instructionId },
        envelopeFingerprint: fingerprint,
      }),
    };
    const redis = {
      acquire: jest.fn().mockResolvedValue('UNAVAILABLE'),
      release: jest.fn().mockResolvedValue(undefined),
    };
    const service = new BridgeIngestionService({
      rsaKeys: {} as never,
      redis: redis as never,
      processor: processor as never,
    });
    return { sender, recipient, instruction, packet, service, processor, redis };
  }

  it('settles once and returns the original outcome for a replay', async () => {
    const scenario = await createScenario(1_000, 250, 'settled');
    const bridgeObjectId = new Types.ObjectId().toString();

    const first = await scenario.service.submit(
      'bridge-test',
      bridgeObjectId,
      'upload-settled-1',
      [scenario.packet],
    );
    const replay = await scenario.service.submit(
      'bridge-test',
      bridgeObjectId,
      'upload-settled-2',
      [scenario.packet],
    );

    expect(first.upload.packetResults[0]?.status).toBe('ACCEPTED');
    expect(replay.upload.packetResults[0]?.status).toBe('DUPLICATE');
    expect((await AccountModel.findById(scenario.sender._id).exec())?.balanceMinor).toBe(750);
    expect((await AccountModel.findById(scenario.recipient._id).exec())?.balanceMinor).toBe(750);
    expect(await TransactionModel.countDocuments({ instructionId: scenario.instruction._id })).toBe(1);
  });

  it('persists a terminal rejection without changing balances when funds are insufficient', async () => {
    const scenario = await createScenario(100, 250, 'insufficient');
    const result = await scenario.service.submit(
      'bridge-test',
      new Types.ObjectId().toString(),
      'upload-insufficient',
      [scenario.packet],
    );

    expect(result.upload.packetResults[0]?.status).toBe('REJECTED');
    expect(result.upload.packetResults[0]?.failureCode).toBe('INSUFFICIENT_BALANCE');
    expect((await AccountModel.findById(scenario.sender._id).exec())?.balanceMinor).toBe(100);
    expect((await AccountModel.findById(scenario.recipient._id).exec())?.balanceMinor).toBe(500);
    expect(await TransactionModel.countDocuments({ instructionId: scenario.instruction._id })).toBe(1);
  });

  it('rolls back the debit if the credit write fails inside the transaction', async () => {
    const scenario = await createScenario(1_000, 250, 'rollback');
    const originalUpdateOne = AccountModel.updateOne.bind(AccountModel);
    let updateCount = 0;
    const updateSpy = jest.spyOn(AccountModel, 'updateOne').mockImplementation(((
      ...args: Parameters<typeof AccountModel.updateOne>
    ) => {
      updateCount += 1;
      if (updateCount === 2) {
        return {
          exec: async () => {
            throw new Error('INTEGRATION_FORCED_CREDIT_FAILURE');
          },
        } as never;
      }
      return originalUpdateOne(...args);
    }) as typeof AccountModel.updateOne);

    try {
      const result = await scenario.service.submit(
        'bridge-test',
        new Types.ObjectId().toString(),
        'upload-rollback',
        [scenario.packet],
      );
      expect(result.upload.packetResults[0]?.status).toBe('RETRYABLE');
      expect((await AccountModel.findById(scenario.sender._id).exec())?.balanceMinor).toBe(1_000);
      expect((await AccountModel.findById(scenario.recipient._id).exec())?.balanceMinor).toBe(500);
      expect(await TransactionModel.countDocuments({ instructionId: scenario.instruction._id })).toBe(0);
    } finally {
      updateSpy.mockRestore();
    }
  });

  it('keeps a single settlement under concurrent duplicate submissions', async () => {
    const scenario = await createScenario(1_000, 250, 'concurrent');
    const bridgeObjectId = new Types.ObjectId().toString();
    const results = await Promise.all([
      scenario.service.submit('bridge-test', bridgeObjectId, 'upload-concurrent-1', [scenario.packet]),
      scenario.service.submit('bridge-test', bridgeObjectId, 'upload-concurrent-2', [scenario.packet]),
    ]);

    const retryable = results.find((result) =>
      result.upload.packetResults.some((packetResult) => packetResult.status === 'RETRYABLE'),
    );
    if (retryable) {
      await scenario.service.submit(
        'bridge-test',
        bridgeObjectId,
        'upload-concurrent-retry',
        [scenario.packet],
      );
    }

    expect(await TransactionModel.countDocuments({ instructionId: scenario.instruction._id })).toBe(1);
    expect((await AccountModel.findById(scenario.sender._id).exec())?.balanceMinor).toBe(750);
    expect((await AccountModel.findById(scenario.recipient._id).exec())?.balanceMinor).toBe(750);
  });
});

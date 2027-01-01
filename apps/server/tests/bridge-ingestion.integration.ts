import assert from 'node:assert/strict';
import express from 'express';
import { after, before, beforeEach, describe, it } from 'node:test';
import request from 'supertest';
import { createHash, generateKeyPairSync } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import type { BridgePacketUploadItem, EncryptedEnvelope } from '@syncpay/shared';
import { signCanonicalInstruction } from '../src/crypto/canonical-payment-instruction.js';
import {
  computeCiphertextHash,
  computeEnvelopeFingerprint,
  encryptSignedInstruction,
} from '../src/crypto/hybrid-envelope.js';
import { AccountModel } from '../src/models/account.model.js';
import { BridgeUploadModel } from '../src/models/bridge-upload.model.js';
import { DeviceModel } from '../src/models/device.model.js';
import { IdempotencyRecordModel } from '../src/models/idempotency-record.model.js';
import { MeshPacketModel } from '../src/models/mesh-packet.model.js';
import { PaymentInstructionModel } from '../src/models/payment-instruction.model.js';
import { TransactionModel } from '../src/models/transaction.model.js';
import { UserModel } from '../src/models/user.model.js';
import { createDemoRouter } from '../src/routes/demo.js';
import { BridgeIngestionService } from '../src/services/bridge-ingestion-service.js';
import { MeshSimulationService } from '../src/services/mesh-simulation-service.js';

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
  before(
    async () => {
      await mongoose.connect(mongoUri!, { serverSelectionTimeoutMS: 15_000 });
      await Promise.all([
        AccountModel.syncIndexes(),
        BridgeUploadModel.syncIndexes(),
        DeviceModel.syncIndexes(),
        IdempotencyRecordModel.syncIndexes(),
        MeshPacketModel.syncIndexes(),
        PaymentInstructionModel.syncIndexes(),
        TransactionModel.syncIndexes(),
        UserModel.syncIndexes(),
      ]);
    },
    { timeout: 30_000 },
  );

  beforeEach(async () => {
    await Promise.all([
      AccountModel.deleteMany({}),
      BridgeUploadModel.deleteMany({}),
      DeviceModel.deleteMany({}),
      IdempotencyRecordModel.deleteMany({}),
      MeshPacketModel.deleteMany({}),
      PaymentInstructionModel.deleteMany({}),
      TransactionModel.deleteMany({}),
      UserModel.deleteMany({}),
    ]);
  });

  after(
    async () => {
      await mongoose.disconnect();
    },
    { timeout: 30_000 },
  );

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
      instructionId: instruction._id.toString(),
      ciphertextHash,
      encryptedEnvelope: envelope,
      envelopeFingerprint: fingerprint,
    };
    const processor = {
      process: async () => ({
        instruction: { instructionId: instruction.instructionId },
        envelopeFingerprint: fingerprint,
      }),
    };
    const redis = {
      acquire: async () => 'UNAVAILABLE',
      release: async () => undefined,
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

    const first = await scenario.service.submit('bridge-test', bridgeObjectId, 'upload-settled-1', [
      scenario.packet,
    ]);
    const replay = await scenario.service.submit(
      'bridge-test',
      bridgeObjectId,
      'upload-settled-2',
      [scenario.packet],
    );

    assert.equal(first.upload.packetResults[0]?.status, 'ACCEPTED');
    assert.equal(replay.upload.packetResults[0]?.status, 'DUPLICATE');
    assert.equal((await AccountModel.findById(scenario.sender._id).exec())?.balanceMinor, 750);
    assert.equal((await AccountModel.findById(scenario.recipient._id).exec())?.balanceMinor, 750);
    assert.equal(
      await TransactionModel.countDocuments({ instructionId: scenario.instruction._id }),
      1,
    );
  });

  it('persists a terminal rejection without changing balances when funds are insufficient', async () => {
    const scenario = await createScenario(100, 250, 'insufficient');
    const result = await scenario.service.submit(
      'bridge-test',
      new Types.ObjectId().toString(),
      'upload-insufficient',
      [scenario.packet],
    );

    assert.equal(result.upload.packetResults[0]?.status, 'REJECTED');
    assert.equal(result.upload.packetResults[0]?.failureCode, 'INSUFFICIENT_BALANCE');
    assert.equal((await AccountModel.findById(scenario.sender._id).exec())?.balanceMinor, 100);
    assert.equal((await AccountModel.findById(scenario.recipient._id).exec())?.balanceMinor, 500);
    assert.equal(
      await TransactionModel.countDocuments({ instructionId: scenario.instruction._id }),
      1,
    );
  });

  it('rolls back the debit if the credit write fails inside the transaction', async () => {
    const scenario = await createScenario(1_000, 250, 'rollback');
    const originalUpdateOne = AccountModel.updateOne.bind(AccountModel);
    let updateCount = 0;
    AccountModel.updateOne = ((...args: Parameters<typeof AccountModel.updateOne>) => {
      updateCount += 1;
      if (updateCount === 2) {
        return {
          exec: async () => {
            throw new Error('INTEGRATION_FORCED_CREDIT_FAILURE');
          },
        } as never;
      }
      return originalUpdateOne(...args);
    }) as typeof AccountModel.updateOne;

    try {
      const result = await scenario.service.submit(
        'bridge-test',
        new Types.ObjectId().toString(),
        'upload-rollback',
        [scenario.packet],
      );
      assert.equal(result.upload.packetResults[0]?.status, 'RETRYABLE');
      assert.equal((await AccountModel.findById(scenario.sender._id).exec())?.balanceMinor, 1_000);
      assert.equal((await AccountModel.findById(scenario.recipient._id).exec())?.balanceMinor, 500);
      assert.equal(
        await TransactionModel.countDocuments({ instructionId: scenario.instruction._id }),
        0,
      );
    } finally {
      AccountModel.updateOne = originalUpdateOne;
    }
  });

  it('keeps a single settlement under concurrent duplicate submissions', async () => {
    const scenario = await createScenario(1_000, 250, 'concurrent');
    const bridgeObjectId = new Types.ObjectId().toString();
    const results = await Promise.all([
      scenario.service.submit('bridge-test', bridgeObjectId, 'upload-concurrent-1', [
        scenario.packet,
      ]),
      scenario.service.submit('bridge-test', bridgeObjectId, 'upload-concurrent-2', [
        scenario.packet,
      ]),
    ]);

    const retryable = results.find((result) =>
      result.upload.packetResults.some((packetResult) => packetResult.status === 'RETRYABLE'),
    );
    if (retryable) {
      await scenario.service.submit('bridge-test', bridgeObjectId, 'upload-concurrent-retry', [
        scenario.packet,
      ]);
    }

    assert.equal(
      await TransactionModel.countDocuments({ instructionId: scenario.instruction._id }),
      1,
    );
    assert.equal((await AccountModel.findById(scenario.sender._id).exec())?.balanceMinor, 750);
    assert.equal((await AccountModel.findById(scenario.recipient._id).exec())?.balanceMinor, 750);
  });

  it('creates, gossips, bridges, validates, and settles an encrypted payment end to end', async () => {
    const senderUser = await UserModel.create({
      userId: 'e2e-sender',
      displayName: 'E2E Sender',
      status: 'ACTIVE',
    });
    const recipientUser = await UserModel.create({
      userId: 'e2e-recipient',
      displayName: 'E2E Recipient',
      status: 'ACTIVE',
    });
    const sender = await AccountModel.create({
      accountId: 'e2e-sender-account',
      ownerId: senderUser._id,
      vpa: 'sender@syncpay.test',
      currency: 'INR',
      balanceMinor: 1_000,
      status: 'ACTIVE',
    });
    const recipient = await AccountModel.create({
      accountId: 'e2e-recipient-account',
      ownerId: recipientUser._id,
      vpa: 'recipient@syncpay.test',
      currency: 'INR',
      balanceMinor: 500,
      status: 'ACTIVE',
    });
    const signingKeys = generateKeyPairSync('ed25519');
    const signingPublicKeyPem = signingKeys.publicKey
      .export({ type: 'spki', format: 'pem' })
      .toString();
    await DeviceModel.create({
      deviceId: 'phone-alice',
      ownerId: senderUser._id,
      status: 'ACTIVE',
      bridgeEnabled: false,
      publicKeyMetadata: {
        algorithm: 'Ed25519',
        keyId: 'key-phone-alice',
        fingerprint: createHash('sha256').update(signingPublicKeyPem).digest('hex'),
        publicKeyPem: signingPublicKeyPem,
        registeredAt: new Date(),
      },
    });
    await DeviceModel.create({
      deviceId: 'phone-bridge',
      ownerId: senderUser._id,
      status: 'ACTIVE',
      bridgeEnabled: true,
    });

    const canonicalInstruction = {
      instructionId: 'e2e-instruction-1',
      senderAccountId: sender.accountId,
      recipientAccountId: recipient.accountId,
      amountMinor: 250,
      currency: 'INR',
      nonce: 'e2e-nonce-0123456789abcdef',
      expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      canonicalizationVersion: 1 as const,
    };
    const signedAt = new Date().toISOString();
    const signatureBase64 = signCanonicalInstruction(
      canonicalInstruction,
      signingKeys.privateKey,
    ).toString('base64');
    const rsaPair = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const rsaKeys = {
      keyId: 'e2e-rsa-key',
      privateKey: rsaPair.privateKey,
      publicKey: rsaPair.publicKey,
      publicKeyPem: rsaPair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    };
    const envelope: EncryptedEnvelope = encryptSignedInstruction(
      Buffer.from(
        JSON.stringify({
          ...canonicalInstruction,
          signingDeviceId: 'phone-alice',
          signingKeyId: 'key-phone-alice',
          signedAt,
          signatureBase64,
        }),
      ),
      rsaPair.publicKey,
      rsaKeys.keyId,
    );
    const fingerprint = computeEnvelopeFingerprint(envelope);
    const ciphertextHash = computeCiphertextHash(envelope);
    const meshService = new MeshSimulationService();
    const redis = {
      acquire: async () => 'UNAVAILABLE',
      release: async () => undefined,
    };
    const bridgeService = new BridgeIngestionService({ rsaKeys, redis: redis as never });
    const app = express();
    app.use(express.json());
    app.use(createDemoRouter({ rsaKeys, meshService, bridgeService }));

    const sent = await request(app)
      .post('/api/demo/send')
      .send({
        sourceDeviceId: 'phone-alice',
        encryptedEnvelope: envelope,
        envelopeFingerprint: fingerprint,
        ciphertextHash,
        ttlRemaining: 6,
      })
      .expect(202);
    assert.equal(sent.body.packetId, 'packet-e2e-instruction-1');

    await meshService.runGossipRound();
    await meshService.runGossipRound();
    await meshService.runGossipRound();
    assert.equal((await meshService.getState()).packets[0]?.status, 'HELD_BY_BRIDGE');
    await meshService.runGossipRound();
    assert.equal((await meshService.getState()).packets[0]?.status, 'HELD_BY_BRIDGE');

    const flushed = await request(app).post('/api/mesh/flush').expect(200);
    assert.equal(flushed.body.uploads[0]?.packetResults[0]?.status, 'ACCEPTED');
    assert.equal((await AccountModel.findById(sender._id).exec())?.balanceMinor, 750);
    assert.equal((await AccountModel.findById(recipient._id).exec())?.balanceMinor, 750);
    assert.equal(await TransactionModel.countDocuments(), 1);
  });
});

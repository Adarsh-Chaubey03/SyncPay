import { Schema, Types } from 'mongoose';
import {
  AccountModel,
  BridgeUploadModel,
  DeviceModel,
  IdempotencyRecordModel,
  MeshPacketModel,
  PaymentInstructionModel,
  TransactionModel,
  UserModel,
} from '../src/models/index.js';

const objectId = () => new Types.ObjectId();

describe('Mongoose schemas', () => {
  it('requires user identity fields and rejects malformed optional email', async () => {
    await expect(new UserModel({}).validate()).rejects.toMatchObject({
      errors: expect.objectContaining({
        userId: expect.anything(),
        displayName: expect.anything(),
      }),
    });

    await expect(
      new UserModel({
        userId: 'user-1',
        displayName: 'Sync User',
        email: 'not-an-email',
      }).validate(),
    ).rejects.toMatchObject({
      errors: expect.objectContaining({ email: expect.anything() }),
    });

    expect(UserModel.schema.path('password')).toBeUndefined();
    expect(UserModel.schema.path('privateKey')).toBeUndefined();
  });

  it('requires account ownership and enforces non-negative integer minor units', async () => {
    const account = new AccountModel({
      accountId: 'acct-1',
      ownerId: objectId(),
      vpa: 'person@syncpay',
      currency: 'INR',
      balanceMinor: 10.5,
    });

    await expect(account.validate()).rejects.toMatchObject({
      errors: expect.objectContaining({ balanceMinor: expect.anything() }),
    });
    expect(AccountModel.schema.path('ownerId').options.ref).toBe('User');
    expect(AccountModel.schema.path('balanceMinor').options.min).toBe(0);
  });

  it('accepts account IDs and rejects VPA-shaped account IDs', async () => {
    const accountFields = {
      ownerId: objectId(),
      vpa: 'person@syncpay',
      currency: 'INR',
      balanceMinor: 10,
    };
    await expect(
      new AccountModel({ ...accountFields, accountId: 'acct-123' }).validate(),
    ).resolves.toBeUndefined();
    await expect(
      new AccountModel({ ...accountFields, accountId: 'person@syncpay' }).validate(),
    ).rejects.toMatchObject({
      errors: expect.objectContaining({ accountId: expect.anything() }),
    });
  });

  it('rejects invalid device key metadata and references the owning user', async () => {
    const device = new DeviceModel({
      deviceId: 'device-1',
      ownerId: objectId(),
      publicKeyMetadata: {
        algorithm: 'Ed25519',
        keyId: 'ed25519-key-1',
        fingerprint: 'invalid',
        publicKeyPem: '-----BEGIN PUBLIC KEY-----',
        registeredAt: new Date(),
      },
    });

    await expect(device.validate()).rejects.toMatchObject({
      errors: expect.objectContaining({
        'publicKeyMetadata.fingerprint': expect.anything(),
      }),
    });
    expect(DeviceModel.schema.path('ownerId').options.ref).toBe('User');
    expect(DeviceModel.schema.path('privateKey')).toBeUndefined();
    expect(PaymentInstructionModel.schema.path('privateKey')).toBeUndefined();
    expect(MeshPacketModel.schema.path('privateKey')).toBeUndefined();
  });

  it('rejects invalid instruction amounts and self-transfers', async () => {
    const accountId = objectId();
    const instruction = new PaymentInstructionModel({
      instructionId: 'pi-1',
      senderAccountId: accountId,
      recipientAccountId: accountId,
      amountMinor: 0,
      currency: 'INR',
      nonce: 'nonce-value-long-enough',
      expiresAt: new Date(Date.now() + 60_000),
    });

    await expect(instruction.validate()).rejects.toMatchObject({
      errors: expect.objectContaining({
        amountMinor: expect.anything(),
        recipientAccountId: expect.anything(),
      }),
    });
    expect(PaymentInstructionModel.schema.path('senderAccountId').options.ref).toBe('Account');
  });

  it('requires valid mesh transport metadata without implying payment settlement', async () => {
    const packet = new MeshPacketModel({
      packetId: 'packet-1',
      instructionId: objectId(),
      ciphertextHash: 'invalid',
      hopCount: -1,
      ttlRemaining: -1,
      status: 'SETTLED',
    });

    await expect(packet.validate()).rejects.toMatchObject({
      errors: expect.objectContaining({
        ciphertextHash: expect.anything(),
        hopCount: expect.anything(),
        ttlRemaining: expect.anything(),
        status: expect.anything(),
      }),
    });
    expect(MeshPacketModel.schema.path('instructionId').options.ref).toBe('PaymentInstruction');
  });

  it('constrains transaction outcomes and account/instruction references', async () => {
    const transaction = new TransactionModel({
      transactionId: 'txn-1',
      instructionId: objectId(),
      senderAccountId: objectId(),
      recipientAccountId: objectId(),
      bridgeUploadId: objectId(),
      amountMinor: 1.25,
      currency: 'INR',
      ciphertextHash: 'a'.repeat(64),
      status: 'DELIVERED',
    });

    await expect(transaction.validate()).rejects.toMatchObject({
      errors: expect.objectContaining({
        amountMinor: expect.anything(),
        status: expect.anything(),
      }),
    });
    expect(TransactionModel.schema.path('instructionId').options.ref).toBe('PaymentInstruction');
    expect(TransactionModel.schema.path('senderAccountId').options.ref).toBe('Account');
    expect(TransactionModel.schema.path('bridgeUploadId').options.ref).toBe('BridgeUpload');
  });

  it('requires durable idempotency metadata and a bounded bridge upload packet list', async () => {
    const record = new IdempotencyRecordModel({
      key: 'not-a-digest',
      expiresAt: new Date(Date.now() + 60_000),
      status: 'UNKNOWN',
    });
    const upload = new BridgeUploadModel({
      uploadId: 'upload-1',
      bridgeDeviceId: objectId(),
      packetIds: [],
    });

    await expect(record.validate()).rejects.toMatchObject({
      errors: expect.objectContaining({
        key: expect.anything(),
        status: expect.anything(),
      }),
    });
    await expect(upload.validate()).rejects.toMatchObject({
      errors: expect.objectContaining({ packetIds: expect.anything() }),
    });
    expect(BridgeUploadModel.schema.path('bridgeDeviceId').options.ref).toBe('Device');
    expect(IdempotencyRecordModel.schema.path('instructionId').options.ref).toBe(
      'PaymentInstruction',
    );
    expect(IdempotencyRecordModel.schema.path('transactionId').options.ref).toBe('Transaction');
  });
});

describe('durable index definitions', () => {
  function namedIndex(schema: Schema, name: string) {
    return schema.indexes().find(([, options]) => options.name === name);
  }

  it.each([
    [UserModel, 'user_id_unique'],
    [AccountModel, 'account_vpa_unique'],
    [DeviceModel, 'device_owner_device_unique'],
    [PaymentInstructionModel, 'payment_instruction_id_unique'],
    [PaymentInstructionModel, 'payment_instruction_device_nonce_unique'],
    [MeshPacketModel, 'mesh_packet_id_unique'],
    [TransactionModel, 'transaction_id_unique'],
    [TransactionModel, 'transaction_instruction_unique'],
    [IdempotencyRecordModel, 'idempotency_key_unique'],
    [BridgeUploadModel, 'bridge_upload_id_unique'],
  ])('defines unique index %s', (model, name) => {
    const index = namedIndex(model.schema, name);

    expect(index).toBeDefined();
    expect(index?.[1].unique).toBe(true);
  });

  it('uniquely indexes settled ciphertext only and does not TTL-delete idempotency evidence', () => {
    const settledDigestIndex = namedIndex(
      TransactionModel.schema,
      'transaction_settled_ciphertext_unique',
    );
    const expiryIndex = namedIndex(IdempotencyRecordModel.schema, 'idempotency_expiry_scan');

    expect(settledDigestIndex?.[1]).toMatchObject({
      unique: true,
      partialFilterExpression: { status: 'SETTLED' },
    });
    expect(expiryIndex?.[1].expireAfterSeconds).toBeUndefined();
  });
});

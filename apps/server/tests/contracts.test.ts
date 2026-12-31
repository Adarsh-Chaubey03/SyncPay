import {
  type Account,
  type ApiResponse,
  type BridgeUpload,
  type BridgeUploadRequest,
  type Device,
  type IdempotencyReceipt,
  MESH_PACKET_TRANSITIONS,
  type MeshPacket,
  PAYMENT_INSTRUCTION_TRANSITIONS,
  type PaymentInstruction,
  TERMINAL_MESH_PACKET_STATES,
  TERMINAL_PAYMENT_INSTRUCTION_STATES,
  TERMINAL_TRANSACTION_STATES,
  TRANSACTION_TRANSITIONS,
  type Transaction,
  type User,
} from '@syncpay/shared';

describe('shared package exports', () => {
  it('exports public domain contracts without persistence identifiers', () => {
    const user: User = {
      userId: 'user-1',
      displayName: 'User',
      status: 'ACTIVE',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const account: Account = {
      accountId: 'account-1',
      ownerUserId: user.userId,
      currency: 'INR',
      balanceMinor: 1250,
      status: 'ACTIVE',
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
    const device: Device = {
      deviceId: 'device-1',
      ownerUserId: user.userId,
      status: 'ACTIVE',
      bridgeEnabled: false,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
    const transaction: Transaction = {
      transactionId: 'transaction-1',
      instructionId: 'instruction-1',
      senderAccountId: account.accountId,
      recipientAccountId: 'account-2',
      bridgeUploadId: 'upload-1',
      amountMinor: 100,
      currency: 'INR',
      ciphertextHash: 'a'.repeat(64),
      status: 'PENDING',
      createdAt: user.createdAt,
    };
    const instruction: PaymentInstruction = {
      instructionId: 'instruction-1',
      senderAccountId: account.accountId,
      recipientAccountId: 'account-2',
      amountMinor: 100,
      currency: 'INR',
      nonce: '0123456789abcdef',
      status: 'CREATED',
      expiresAt: user.createdAt,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
    const packet: MeshPacket = {
      packetId: 'packet-1',
      instructionId: instruction.instructionId,
      ciphertextHash: 'a'.repeat(64),
      hopCount: 0,
      ttlRemaining: 3,
      status: 'INJECTED',
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
    const idempotency: IdempotencyReceipt = {
      key: packet.ciphertextHash,
      instructionId: instruction.instructionId,
      status: 'PROCESSING',
      expiresAt: user.createdAt,
    };
    const bridgeUpload: BridgeUpload = {
      uploadId: 'upload-1',
      bridgeDeviceId: device.deviceId,
      packetIds: [packet.packetId],
      status: 'RECEIVED',
      receivedAt: user.createdAt,
      packetResults: [],
    };
    const response: ApiResponse<Account> = {
      ok: true,
      data: account,
      meta: { requestId: 'request-1' },
    };
    const upload: BridgeUploadRequest = { packets: [] };

    expect([
      device.deviceId,
      transaction.transactionId,
      idempotency.status,
      bridgeUpload.status,
      response.ok,
      upload.packets,
    ]).toEqual(['device-1', 'transaction-1', 'PROCESSING', 'RECEIVED', true, []]);
  });
});

describe('payment, transport, and transaction state definitions', () => {
  it('defines distinct allowed transitions and terminal states', () => {
    expect(PAYMENT_INSTRUCTION_TRANSITIONS.CREATED).toEqual(['SIGNED', 'DISCARDED']);
    expect(PAYMENT_INSTRUCTION_TRANSITIONS.CREATED).not.toContain('ENCRYPTED');
    expect(PAYMENT_INSTRUCTION_TRANSITIONS.QUEUED).toEqual(['DISCARDED']);
    expect(MESH_PACKET_TRANSITIONS.UPLOAD_PENDING).toEqual([
      'UPLOAD_ACKNOWLEDGED',
      'UPLOAD_FAILED',
    ]);
    expect(TRANSACTION_TRANSITIONS.PENDING).toEqual(['SETTLED', 'REJECTED']);
    expect(TERMINAL_PAYMENT_INSTRUCTION_STATES).toEqual(['DISCARDED']);
    expect(TERMINAL_MESH_PACKET_STATES).toContain('UPLOAD_ACKNOWLEDGED');
    expect(TERMINAL_TRANSACTION_STATES).toEqual(['SETTLED', 'REJECTED']);
    expect(MESH_PACKET_TRANSITIONS.UPLOAD_ACKNOWLEDGED).toEqual([]);
    expect(TRANSACTION_TRANSITIONS.SETTLED).toEqual([]);
    expect(TRANSACTION_TRANSITIONS.PENDING).not.toContain('UPLOAD_ACKNOWLEDGED');
  });
});

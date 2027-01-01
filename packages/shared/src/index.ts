export * from './contracts/account.js';
export * from './contracts/api.js';
export * from './contracts/bridge-upload.js';
export * from './contracts/common.js';
export * from './contracts/crypto.js';
export * from './contracts/device.js';
export * from './contracts/idempotency.js';
export * from './contracts/mesh-packet.js';
export * from './contracts/mesh-simulation.js';
export * from './contracts/payment-instruction.js';
export * from './contracts/transaction.js';
export * from './contracts/user.js';
export * from './state-machines.js';

export type LocalPacketStatus =
  | 'QUEUED'
  | 'TRANSMISSION_PENDING'
  | 'UPLOAD_FAILED'
  | 'UPLOAD_ACKNOWLEDGED'
  | 'TTL_EXPIRED'
  | 'DISCARDED';

export type LocalPaymentInstructionStatus =
  'CREATED' | 'SIGNED' | 'ENCRYPTED' | 'QUEUED' | 'DISCARDED';

export type SyncStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';

export type OfflineQueuedPacket = {
  packetId: string;
  instructionId: string;
  ciphertextHash: string;
  ciphertextHashVersion: 2;
  encryptedEnvelope: import('./contracts/crypto.js').EncryptedEnvelope;
  envelopeFingerprint: import('./contracts/crypto.js').EnvelopeFingerprint;
  hopCount: number;
  ttlRemaining: number;
  status: LocalPacketStatus;
  syncStatus?: SyncStatus;
  syncAttempts?: number;
  lastSyncAttempt?: string;
  lastSyncError?: string;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
};

export type LocalPaymentLifecycle = {
  instructionId: string;
  status: LocalPaymentInstructionStatus;
  packetId?: string;
  packetStatus?: LocalPacketStatus;
  createdAt: string;
  updatedAt: string;
};

export type WorkspacePackageVersion = {
  name: '@syncpay/shared';
  version: '0.0.0';
};

export const SHARED_PACKAGE: WorkspacePackageVersion = {
  name: '@syncpay/shared',
  version: '0.0.0',
};

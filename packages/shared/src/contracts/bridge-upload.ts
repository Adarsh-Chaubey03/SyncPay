import type { IsoDateTime, ResourceId } from './common.js';

export type BridgeUploadStatus = 'RECEIVED' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

export type BridgePacketProcessingStatus =
  'PENDING' | 'ACCEPTED' | 'REJECTED' | 'DUPLICATE' | 'RETRYABLE';

export type BridgePacketUploadItem = {
  packetId: ResourceId;
  instructionId: ResourceId;
  ciphertextHash: string;
  encryptedEnvelope: import('./crypto.js').EncryptedEnvelope;
  envelopeFingerprint: import('./crypto.js').EnvelopeFingerprint;
};

export type BridgePacketUploadResult = {
  packetId: ResourceId;
  instructionId: ResourceId;
  status: BridgePacketProcessingStatus;
  failureCode?: string;
  transactionId?: ResourceId;
};

export type BridgeUploadRequest = {
  packets: BridgePacketUploadItem[];
};

export type BridgeUpload = {
  uploadId: ResourceId;
  bridgeDeviceId: ResourceId;
  packetIds: ResourceId[];
  status: BridgeUploadStatus;
  receivedAt: IsoDateTime;
  completedAt?: IsoDateTime;
  failureCode?: string;
  packetResults: BridgePacketUploadResult[];
};

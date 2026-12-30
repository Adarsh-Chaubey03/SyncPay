import type { IsoDateTime, ResourceId } from './common.js';
import type { EncryptedEnvelope, EnvelopeFingerprint } from './crypto.js';

export type MeshPacketStatus =
  | 'INJECTED'
  | 'FORWARDING'
  | 'RELAYED'
  | 'HELD_BY_BRIDGE'
  | 'UPLOAD_PENDING'
  | 'UPLOAD_ACKNOWLEDGED'
  | 'UPLOAD_FAILED'
  | 'TTL_EXPIRED';

export type MeshPacket = {
  packetId: ResourceId;
  instructionId: ResourceId;
  ciphertextHash: string;
  encryptedEnvelope?: EncryptedEnvelope;
  envelopeFingerprint?: EnvelopeFingerprint;
  hopCount: number;
  ttlRemaining: number;
  status: MeshPacketStatus;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
};

export type BridgePacketUploadItem = {
  packetId: ResourceId;
  instructionId: ResourceId;
  ciphertextHash: string;
  ciphertext: string;
  hopCount: number;
  ttlRemaining: number;
};

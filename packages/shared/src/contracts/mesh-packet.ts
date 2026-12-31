import type { IsoDateTime, ResourceId } from './common.js';
import type { EncryptedEnvelope, EnvelopeFingerprint } from './crypto.js';
import type { MeshForwardingEvent } from './mesh-simulation.js';

export type MeshPacketSimulationRecord = {
  sourceDeviceId: ResourceId;
  holderDeviceIds: ResourceId[];
  forwardingHistory: MeshForwardingEvent[];
  collectedByBridgeIds: ResourceId[];
};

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
  simulation?: MeshPacketSimulationRecord;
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

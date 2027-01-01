import type { EncryptedEnvelope, EnvelopeFingerprint } from './crypto.js';
import type { MeshPacketStatus } from './mesh-packet.js';

export type SimulatedDeviceRole = 'SENDER' | 'RELAY' | 'BRIDGE';
export type SimulatedDeviceAvailability = 'AVAILABLE' | 'UNAVAILABLE';

export const DEFAULT_MESH_TTL = 10;

export type RegisterSimulatedDeviceRequest = {
  deviceId: string;
  role: SimulatedDeviceRole;
};

export type SimulatedDevice = {
  deviceId: string;
  role: SimulatedDeviceRole;
  availability: SimulatedDeviceAvailability;
  bridgeEnabled: boolean;
  connectedPeerIds: string[];
  createdAt: string;
  lastActivityAt: string;
};

export type MeshForwardingEvent = {
  eventId: string;
  fromDeviceId: string;
  toDeviceId: string;
  hopCount: number;
  ttlRemaining: number;
  occurredAt: string;
};

export type MeshSimulationPacket = {
  packetId: string;
  instructionId: string;
  ciphertextHash: string;
  status: MeshPacketStatus;
  hopCount: number;
  ttlRemaining: number;
  sourceDeviceId: string;
  holderDeviceIds: string[];
  forwardingHistory: MeshForwardingEvent[];
  collectedByBridgeIds: string[];
  expiresAt: string;
  updatedAt: string;
};

export type MeshSimulationState = {
  devices: SimulatedDevice[];
  packets: MeshSimulationPacket[];
};

export type MeshForwardingOutcome = {
  packetId: string;
  fromDeviceId: string;
  toDeviceId: string;
  delivered: boolean;
  status?: MeshPacketStatus;
  ttlRemaining?: number;
  reason?: 'DUPLICATE' | 'UNAVAILABLE_DEVICE' | 'DISCONNECTED' | 'EXPIRED' | 'TTL_EXHAUSTED';
};

export type GossipRoundResult = {
  forwarded: number;
  expired: number;
  outcomes: MeshForwardingOutcome[];
};

export type BridgeCollectedPacket = {
  packetId: string;
  instructionId: string;
  ciphertextHash: string;
  envelopeFingerprint: EnvelopeFingerprint;
  encryptedEnvelope: EncryptedEnvelope;
  hopCount: number;
  ttlRemaining: number;
  expiresAt: string;
};

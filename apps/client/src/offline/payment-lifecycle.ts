import type {
  LocalPacketStatus,
  LocalPaymentInstructionStatus,
  MeshPacketStatus,
  PaymentInstructionStatus,
} from '@syncpay/shared';
import { MESH_PACKET_TRANSITIONS, PAYMENT_INSTRUCTION_TRANSITIONS } from '@syncpay/shared';

export const LOCAL_PAYMENT_TRANSITIONS: Record<
  LocalPaymentInstructionStatus,
  readonly LocalPaymentInstructionStatus[]
> = {
  CREATED: ['SIGNED', 'DISCARDED'],
  SIGNED: ['ENCRYPTED', 'DISCARDED'],
  ENCRYPTED: ['QUEUED', 'DISCARDED'],
  QUEUED: ['DISCARDED'],
  DISCARDED: [],
};

export const LOCAL_PACKET_TRANSITIONS: Record<LocalPacketStatus, readonly LocalPacketStatus[]> = {
  QUEUED: ['TRANSMISSION_PENDING', 'TTL_EXPIRED', 'DISCARDED'],
  TRANSMISSION_PENDING: ['UPLOAD_FAILED', 'UPLOAD_ACKNOWLEDGED', 'TTL_EXPIRED', 'DISCARDED'],
  UPLOAD_FAILED: ['TRANSMISSION_PENDING', 'TTL_EXPIRED', 'DISCARDED'],
  UPLOAD_ACKNOWLEDGED: [],
  TTL_EXPIRED: [],
  DISCARDED: [],
};

export const LOCAL_TO_SHARED_PACKET_STATUS: Record<
  LocalPacketStatus,
  MeshPacketStatus | undefined
> = {
  QUEUED: undefined,
  TRANSMISSION_PENDING: undefined,
  UPLOAD_FAILED: 'UPLOAD_FAILED',
  UPLOAD_ACKNOWLEDGED: 'UPLOAD_ACKNOWLEDGED',
  TTL_EXPIRED: 'TTL_EXPIRED',
  DISCARDED: undefined,
};

export function assertLocalPaymentTransition(
  from: LocalPaymentInstructionStatus,
  to: LocalPaymentInstructionStatus,
): void {
  const allowed = LOCAL_PAYMENT_TRANSITIONS[from];
  if (!allowed?.includes(to)) {
    throw new Error(`INVALID_LOCAL_PAYMENT_TRANSITION:${from}->${to}`);
  }
}

export function assertLocalPacketTransition(from: LocalPacketStatus, to: LocalPacketStatus): void {
  const allowed = LOCAL_PACKET_TRANSITIONS[from];
  if (!allowed?.includes(to)) {
    throw new Error(`INVALID_LOCAL_PACKET_TRANSITION:${from}->${to}`);
  }
}

export function assertSharedMeshTransition(from: MeshPacketStatus, to: MeshPacketStatus): void {
  if (!MESH_PACKET_TRANSITIONS[from].some((candidate) => candidate === to)) {
    throw new Error(`INVALID_SHARED_MESH_TRANSITION:${from}->${to}`);
  }
}

export function assertSharedPaymentTransition(
  from: PaymentInstructionStatus,
  to: PaymentInstructionStatus,
): void {
  if (!PAYMENT_INSTRUCTION_TRANSITIONS[from].some((candidate) => candidate === to)) {
    throw new Error(`INVALID_SHARED_PAYMENT_TRANSITION:${from}->${to}`);
  }
}

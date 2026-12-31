import type { MeshPacketStatus } from './contracts/mesh-packet.js';
import type { PaymentInstructionStatus as InstructionStatus } from './contracts/payment-instruction.js';
import type { TransactionStatus as LedgerStatus } from './contracts/transaction.js';

export const PAYMENT_INSTRUCTION_TRANSITIONS = {
  CREATED: ['SIGNED', 'DISCARDED'],
  SIGNED: ['ENCRYPTED', 'DISCARDED'],
  ENCRYPTED: ['QUEUED', 'DISCARDED'],
  QUEUED: ['DISCARDED'],
  DISCARDED: [],
} as const satisfies Record<InstructionStatus, readonly InstructionStatus[]>;

export const MESH_PACKET_TRANSITIONS = {
  INJECTED: ['FORWARDING', 'TTL_EXPIRED'],
  FORWARDING: ['RELAYED', 'HELD_BY_BRIDGE', 'TTL_EXPIRED'],
  RELAYED: ['FORWARDING', 'HELD_BY_BRIDGE', 'TTL_EXPIRED'],
  HELD_BY_BRIDGE: ['HELD_BY_BRIDGE', 'UPLOAD_PENDING', 'TTL_EXPIRED'],
  UPLOAD_PENDING: ['UPLOAD_ACKNOWLEDGED', 'UPLOAD_FAILED'],
  UPLOAD_FAILED: ['UPLOAD_PENDING'],
  UPLOAD_ACKNOWLEDGED: [],
  TTL_EXPIRED: [],
} as const satisfies Record<MeshPacketStatus, readonly MeshPacketStatus[]>;

export const TRANSACTION_TRANSITIONS = {
  PENDING: ['SETTLED', 'REJECTED'],
  SETTLED: [],
  REJECTED: [],
} as const satisfies Record<LedgerStatus, readonly LedgerStatus[]>;

export const TERMINAL_PAYMENT_INSTRUCTION_STATES = ['DISCARDED'] as const;
export const TERMINAL_MESH_PACKET_STATES = ['UPLOAD_ACKNOWLEDGED', 'TTL_EXPIRED'] as const;
export const TERMINAL_TRANSACTION_STATES = ['SETTLED', 'REJECTED'] as const;

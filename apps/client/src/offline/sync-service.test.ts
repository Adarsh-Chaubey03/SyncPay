import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { OfflineQueuedPacket } from '@syncpay/shared';
import { PacketSyncService } from './sync-service.js';
import { OfflinePaymentQueue } from './payment-queue.js';

describe('PacketSyncService', () => {
  let queue: OfflinePaymentQueue;
  let syncService: PacketSyncService;

  beforeEach(() => {
    queue = {
      listPackets: vi.fn(),
      getPacket: vi.fn(),
      updatePacketSync: vi.fn(),
    } as unknown as OfflinePaymentQueue;

    syncService = new PacketSyncService(
      queue,
      'http://localhost:3000',
      'test-device-123',
    );
  });

  describe('isEligibleForSync', () => {
    it('should mark expired packets as ineligible', () => {
      const expiredPacket: OfflineQueuedPacket = {
        packetId: 'packet-1',
        instructionId: 'instruction-1',
        ciphertextHash: 'abc123',
        ciphertextHashVersion: 2,
        encryptedEnvelope: {} as any,
        envelopeFingerprint: {} as any,
        hopCount: 0,
        ttlRemaining: 3,
        status: 'QUEUED',
        expiresAt: new Date(Date.now() - 1000).toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const eligible = (syncService as any).isEligibleForSync(expiredPacket);
      expect(eligible).toBe(false);
    });

    it('should mark completed packets as ineligible', () => {
      const completedPacket: OfflineQueuedPacket = {
        packetId: 'packet-1',
        instructionId: 'instruction-1',
        ciphertextHash: 'abc123',
        ciphertextHashVersion: 2,
        encryptedEnvelope: {} as any,
        envelopeFingerprint: {} as any,
        hopCount: 0,
        ttlRemaining: 3,
        status: 'QUEUED',
        syncStatus: 'COMPLETED',
        expiresAt: new Date(Date.now() + 10000).toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const eligible = (syncService as any).isEligibleForSync(completedPacket);
      expect(eligible).toBe(false);
    });

    it('should mark in-progress packets as ineligible', () => {
      const inProgressPacket: OfflineQueuedPacket = {
        packetId: 'packet-1',
        instructionId: 'instruction-1',
        ciphertextHash: 'abc123',
        ciphertextHashVersion: 2,
        encryptedEnvelope: {} as any,
        envelopeFingerprint: {} as any,
        hopCount: 0,
        ttlRemaining: 3,
        status: 'QUEUED',
        syncStatus: 'IN_PROGRESS',
        expiresAt: new Date(Date.now() + 10000).toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const eligible = (syncService as any).isEligibleForSync(inProgressPacket);
      expect(eligible).toBe(false);
    });

    it('should mark fresh queued packets as eligible', () => {
      const freshPacket: OfflineQueuedPacket = {
        packetId: 'packet-1',
        instructionId: 'instruction-1',
        ciphertextHash: 'abc123',
        ciphertextHashVersion: 2,
        encryptedEnvelope: {} as any,
        envelopeFingerprint: {} as any,
        hopCount: 0,
        ttlRemaining: 3,
        status: 'QUEUED',
        expiresAt: new Date(Date.now() + 10000).toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const eligible = (syncService as any).isEligibleForSync(freshPacket);
      expect(eligible).toBe(true);
    });
  });

  describe('calculateRetryDelay', () => {
    it('should calculate exponential backoff with jitter', () => {
      const delay0 = (syncService as any).calculateRetryDelay(0);
      const delay1 = (syncService as any).calculateRetryDelay(1);
      const delay2 = (syncService as any).calculateRetryDelay(2);

      // Base delays should be roughly 1s, 2s, 4s
      expect(delay0).toBeGreaterThan(500);
      expect(delay0).toBeLessThan(2000);

      expect(delay1).toBeGreaterThan(1000);
      expect(delay1).toBeLessThan(4000);

      expect(delay2).toBeGreaterThan(2000);
      expect(delay2).toBeLessThan(8000);
    });

    it('should cap at maximum delay', () => {
      const delay = (syncService as any).calculateRetryDelay(20);
      expect(delay).toBeLessThanOrEqual(75000); // 60s + 25% jitter
    });
  });

  describe('isPermanentFailure', () => {
    it('should identify permanent cryptographic failures', () => {
      const permanent = [
        'SIGNATURE_VERIFICATION_FAILED',
        'ENVELOPE_FINGERPRINT_INVALID',
        'CIPHERTEXT_HASH_INVALID',
        'DECRYPTION_FAILED',
        'PAYMENT_INSTRUCTION_EXPIRED',
        'DUPLICATE_NONCE',
      ];

      for (const code of permanent) {
        expect((syncService as any).isPermanentFailure(code)).toBe(true);
      }
    });

    it('should identify retriable failures', () => {
      const retriable = [
        'NETWORK_ERROR',
        'TIMEOUT',
        'INSUFFICIENT_BALANCE',
        'INACTIVE_SENDER',
      ];

      for (const code of retriable) {
        expect((syncService as any).isPermanentFailure(code)).toBe(false);
      }
    });
  });
});

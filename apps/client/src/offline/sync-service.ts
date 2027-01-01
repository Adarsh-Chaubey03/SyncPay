import type {
  OfflineQueuedPacket,
  SyncStatus,
  EncryptedEnvelope,
  EnvelopeFingerprint,
} from '@syncpay/shared';
import { OfflinePaymentQueue } from './payment-queue.js';

type PacketSyncRequest = {
  packetId: string;
  instructionId: string;
  ciphertextHash: string;
  encryptedEnvelope: EncryptedEnvelope;
  envelopeFingerprint: EnvelopeFingerprint;
  hopCount: number;
  ttlRemaining: number;
  expiresAt: string;
};

type PacketSyncResponse = {
  accepted: Array<{
    packetId: string;
    instructionId: string;
    status: 'ACCEPTED' | 'DUPLICATE';
  }>;
  rejected: Array<{
    packetId: string;
    instructionId: string;
    failureCode: string;
  }>;
};

type SyncResult = {
  synchronized: number;
  failed: number;
  skipped: number;
  errors: Array<{ packetId: string; error: string }>;
};

const MAX_RETRY_DELAY_MS = 60_000; // 60 seconds
const BASE_RETRY_DELAY_MS = 1_000; // 1 second
const JITTER_FACTOR = 0.25; // ±25%

export class PacketSyncService {
  private syncInProgress = false;
  private onlineCallbacks: Array<() => void> = [];

  constructor(
    private readonly queue = new OfflinePaymentQueue(),
    private readonly apiBaseUrl = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, '') ?? '',
    private readonly deviceId = '',
  ) {
    // Set up connectivity detection
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => this.handleOnline());
    }
  }

  private handleOnline(): void {
    for (const callback of this.onlineCallbacks) {
      try {
        callback();
      } catch (error) {
        console.error('Online callback error:', error);
      }
    }
  }

  /**
   * Register a callback to be invoked when connectivity is restored
   */
  onOnline(callback: () => void): () => void {
    this.onlineCallbacks.push(callback);
    return () => {
      this.onlineCallbacks = this.onlineCallbacks.filter((cb) => cb !== callback);
    };
  }

  /**
   * Calculate retry delay with exponential backoff and jitter
   */
  private calculateRetryDelay(attempts: number): number {
    const exponential = Math.min(MAX_RETRY_DELAY_MS, BASE_RETRY_DELAY_MS * 2 ** attempts);
    const jitter = exponential * JITTER_FACTOR * (Math.random() * 2 - 1);
    return Math.max(0, exponential + jitter);
  }

  /**
   * Check if a packet is eligible for synchronization
   */
  private isEligibleForSync(packet: OfflineQueuedPacket, now = Date.now()): boolean {
    // Skip if already synchronized
    if (packet.syncStatus === 'COMPLETED') return false;

    // Skip if currently syncing
    if (packet.syncStatus === 'IN_PROGRESS') return false;

    // Skip if expired
    if (new Date(packet.expiresAt).getTime() <= now) return false;

    // Skip if packet is already discarded or acknowledged
    if (packet.status === 'DISCARDED' || packet.status === 'UPLOAD_ACKNOWLEDGED') return false;

    // Check if enough time has passed since last failed attempt
    if (packet.syncStatus === 'FAILED' && packet.lastSyncAttempt) {
      const attempts = packet.syncAttempts ?? 0;
      const retryDelay = this.calculateRetryDelay(attempts);
      const nextRetryTime = new Date(packet.lastSyncAttempt).getTime() + retryDelay;
      if (nextRetryTime > now) return false;
    }

    return true;
  }

  /**
   * Synchronize all eligible packets with the backend
   */
  async synchronize(): Promise<SyncResult> {
    if (this.syncInProgress) {
      throw new Error('SYNC_ALREADY_IN_PROGRESS');
    }

    if (!this.apiBaseUrl) {
      throw new Error('API_BASE_URL_NOT_CONFIGURED');
    }

    if (!this.deviceId) {
      throw new Error('DEVICE_ID_NOT_CONFIGURED');
    }

    this.syncInProgress = true;
    const result: SyncResult = {
      synchronized: 0,
      failed: 0,
      skipped: 0,
      errors: [],
    };

    try {
      // Get all queued packets
      const packets = await this.queue.listPackets();
      const now = Date.now();

      // Filter eligible packets
      const eligible = packets.filter((packet) => this.isEligibleForSync(packet, now));

      if (eligible.length === 0) {
        result.skipped = packets.length;
        return result;
      }

      // Mark packets as in-progress
      for (const packet of eligible) {
        await this.updatePacketSyncStatus(packet.packetId, {
          syncStatus: 'IN_PROGRESS',
          lastSyncAttempt: new Date().toISOString(),
        });
      }

      // Prepare sync request
      const syncRequest: PacketSyncRequest[] = eligible.map((packet) => ({
        packetId: packet.packetId,
        instructionId: packet.instructionId,
        ciphertextHash: packet.ciphertextHash,
        encryptedEnvelope: packet.encryptedEnvelope,
        envelopeFingerprint: packet.envelopeFingerprint,
        hopCount: packet.hopCount,
        ttlRemaining: packet.ttlRemaining,
        expiresAt: packet.expiresAt,
      }));

      // Send sync request
      try {
        const response = await this.syncPackets(syncRequest);

        // Process accepted packets
        for (const accepted of response.accepted) {
          await this.updatePacketSyncStatus(accepted.packetId, {
            syncStatus: 'COMPLETED',
            status: 'UPLOAD_ACKNOWLEDGED',
          });
          result.synchronized++;
        }

        // Process rejected packets
        for (const rejected of response.rejected) {
          const packet = eligible.find((p) => p.packetId === rejected.packetId);
          const attempts = (packet?.syncAttempts ?? 0) + 1;

          // Check if rejection is permanent or temporary
          const isPermanent = this.isPermanentFailure(rejected.failureCode);

          await this.updatePacketSyncStatus(rejected.packetId, {
            syncStatus: isPermanent ? 'COMPLETED' : 'FAILED',
            status: isPermanent ? 'UPLOAD_FAILED' : packet?.status,
            syncAttempts: attempts,
            lastSyncError: rejected.failureCode,
          });

          result.failed++;
          result.errors.push({
            packetId: rejected.packetId,
            error: rejected.failureCode,
          });
        }
      } catch (error) {
        // Network or server error - mark all as failed for retry
        for (const packet of eligible) {
          const attempts = (packet.syncAttempts ?? 0) + 1;
          const errorMessage = error instanceof Error ? error.message : 'SYNC_REQUEST_FAILED';

          await this.updatePacketSyncStatus(packet.packetId, {
            syncStatus: 'FAILED',
            syncAttempts: attempts,
            lastSyncError: errorMessage,
          });

          result.failed++;
          result.errors.push({
            packetId: packet.packetId,
            error: errorMessage,
          });
        }
      }

      result.skipped = packets.length - eligible.length;
      return result;
    } finally {
      this.syncInProgress = false;
    }
  }

  /**
   * Determine if a failure code represents a permanent rejection
   */
  private isPermanentFailure(failureCode: string): boolean {
    const permanentCodes = new Set([
      'SIGNATURE_VERIFICATION_FAILED',
      'ENVELOPE_FINGERPRINT_INVALID',
      'CIPHERTEXT_HASH_INVALID',
      'DECRYPTION_FAILED',
      'MALFORMED_CANONICAL_INSTRUCTION',
      'SIGNING_DEVICE_NOT_REGISTERED',
      'SIGNING_DEVICE_OWNERSHIP_INVALID',
      'PAYMENT_INSTRUCTION_EXPIRED',
      'DUPLICATE_NONCE',
      'UNKNOWN_ACCOUNT',
      'CURRENCY_MISMATCH',
    ]);

    return permanentCodes.has(failureCode);
  }

  /**
   * Send sync request to backend
   */
  private async syncPackets(packets: PacketSyncRequest[]): Promise<PacketSyncResponse> {
    const response = await fetch(`${this.apiBaseUrl}/api/sync/packets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-SyncPay-Device-Id': this.deviceId,
      },
      body: JSON.stringify({ packets }),
    });

    if (!response.ok) {
      let errorMessage = `SYNC_REQUEST_FAILED_${response.status}`;
      try {
        const body = await response.json();
        if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') {
          errorMessage = body.error;
        }
      } catch {
        // Ignore JSON parse errors
      }
      throw new Error(errorMessage);
    }

    return await response.json();
  }

  /**
   * Update packet sync status in IndexedDB
   */
  private async updatePacketSyncStatus(
    packetId: string,
    update: {
      syncStatus?: SyncStatus;
      status?: OfflineQueuedPacket['status'];
      syncAttempts?: number;
      lastSyncError?: string;
      lastSyncAttempt?: string;
    },
  ): Promise<void> {
    await this.queue.updatePacketSync(packetId, update);
  }

  /**
   * Get sync statistics for display
   */
  async getSyncStatistics(): Promise<{
    total: number;
    pending: number;
    inProgress: number;
    completed: number;
    failed: number;
  }> {
    const packets = await this.queue.listPackets();

    return {
      total: packets.length,
      pending: packets.filter((p) => !p.syncStatus || p.syncStatus === 'PENDING').length,
      inProgress: packets.filter((p) => p.syncStatus === 'IN_PROGRESS').length,
      completed: packets.filter((p) => p.syncStatus === 'COMPLETED').length,
      failed: packets.filter((p) => p.syncStatus === 'FAILED').length,
    };
  }
}

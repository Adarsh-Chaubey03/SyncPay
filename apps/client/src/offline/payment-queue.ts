import type {
  LocalPacketStatus,
  LocalPaymentLifecycle,
  OfflineQueuedPacket,
} from '@syncpay/shared';
import type { OfflinePaymentConfig } from '../crypto/payment-crypto.js';
import { computeCiphertextHash } from '../crypto/payment-crypto.js';
import { assertLocalPacketTransition, assertLocalPaymentTransition } from './payment-lifecycle.js';

const DATABASE_NAME = 'syncpay-offline-payment-queue';
const DATABASE_VERSION = 3; // Version 3 adds sync status tracking
const PACKETS_STORE = 'queuedPackets';
const PAYMENTS_STORE = 'paymentLifecycle';
const CONFIG_STORE = 'offlineConfig';

export class DuplicateQueueEntryError extends Error {
  constructor(field: string) {
    super(`DUPLICATE_${field}`);
    this.name = 'DuplicateQueueEntryError';
  }
}

function normalizedStorageError(error: unknown): unknown {
  if (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'QuotaExceededError'
  ) {
    return new Error('STORAGE_QUOTA_EXCEEDED');
  }
  return error;
}

async function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') throw new Error('INDEXED_DB_UNAVAILABLE');
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    let settled = false;
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(PACKETS_STORE)) {
        database.createObjectStore(PACKETS_STORE, { keyPath: 'packetId' });
      }
      const packets = request.transaction?.objectStore(PACKETS_STORE);
      if (!packets) throw new Error('INDEXED_DB_UPGRADE_FAILED');
      if (!packets.indexNames.contains('instructionId')) {
        packets.createIndex('instructionId', 'instructionId', { unique: true });
      }
      if (!packets.indexNames.contains('ciphertextHash')) {
        packets.createIndex('ciphertextHash', 'ciphertextHash', { unique: true });
      }
      if (!packets.indexNames.contains('status')) {
        packets.createIndex('status', 'status', { unique: false });
      }
      if (!packets.indexNames.contains('expiresAt')) {
        packets.createIndex('expiresAt', 'expiresAt', { unique: false });
      }
      if (!packets.indexNames.contains('ttlRemaining')) {
        packets.createIndex('ttlRemaining', 'ttlRemaining', { unique: false });
      }
      if (!packets.indexNames.contains('createdAt')) {
        packets.createIndex('createdAt', 'createdAt', { unique: false });
      }
      // Version 3: Add sync status index
      if (!packets.indexNames.contains('syncStatus')) {
        packets.createIndex('syncStatus', 'syncStatus', { unique: false });
      }
      if (!database.objectStoreNames.contains(PAYMENTS_STORE)) {
        database.createObjectStore(PAYMENTS_STORE, { keyPath: 'instructionId' });
      }
      if (!database.objectStoreNames.contains(CONFIG_STORE)) {
        database.createObjectStore(CONFIG_STORE, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => {
      if (settled) {
        request.result.close();
        return;
      }
      settled = true;
      resolve(request.result);
    };
    request.onerror = () => {
      if (settled) return;
      settled = true;
      reject(request.error ?? new Error('INDEXED_DB_OPEN_FAILED'));
    };
    request.onblocked = () => {
      if (settled) return;
      settled = true;
      reject(new Error('INDEXED_DB_UPGRADE_BLOCKED'));
    };
  });
  try {
    await migrateCiphertextHashes(database);
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('INDEXED_DB_TRANSACTION_ABORTED'));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('INDEXED_DB_REQUEST_FAILED'));
  });
}

async function migrateCiphertextHashes(database: IDBDatabase): Promise<void> {
  const marker = await withTransaction(database, [CONFIG_STORE], 'readonly', async (transaction) =>
    requestResult<{ key: string; value: true } | undefined>(
      transaction.objectStore(CONFIG_STORE).get('ciphertext-hash-v2-migrated'),
    ),
  );
  if (marker?.value) return;

  const existingPackets = await withTransaction(
    database,
    [PACKETS_STORE],
    'readonly',
    async (transaction) =>
      requestResult<OfflineQueuedPacket[]>(transaction.objectStore(PACKETS_STORE).getAll()),
  );
  const migratedPackets = await Promise.all(
    existingPackets
      .filter((packet) => packet.ciphertextHashVersion !== 2)
      .map(async (packet) => ({
        ...packet,
        ciphertextHash: await computeCiphertextHash(packet.encryptedEnvelope),
        ciphertextHashVersion: 2 as const,
      })),
  );
  try {
    await withTransaction(
      database,
      [PACKETS_STORE, CONFIG_STORE],
      'readwrite',
      async (transaction) => {
        const packets = transaction.objectStore(PACKETS_STORE);
        for (const packet of migratedPackets) packets.put(packet);
        transaction.objectStore(CONFIG_STORE).put({
          key: 'ciphertext-hash-v2-migrated',
          value: true,
        });
      },
    );
  } catch (error) {
    if (error instanceof DuplicateQueueEntryError) {
      throw new Error('CIPHERTEXT_HASH_MIGRATION_CONFLICT');
    }
    throw error;
  }
}

async function withTransaction<T>(
  database: IDBDatabase,
  stores: string[],
  mode: IDBTransactionMode,
  operation: (transaction: IDBTransaction) => Promise<T>,
): Promise<T> {
  const transaction = database.transaction(stores, mode);
  const done = transactionDone(transaction);
  void done.catch(() => undefined);
  try {
    const result = await operation(transaction);
    await done;
    return result;
  } catch (error) {
    try {
      transaction.abort();
    } catch (abortError) {
      if (!(abortError instanceof DOMException) || abortError.name !== 'InvalidStateError') {
        throw abortError;
      }
    }
    await done.catch(() => undefined);
    if (error instanceof DOMException && error.name === 'ConstraintError') {
      throw new DuplicateQueueEntryError('PACKET_INSTRUCTION_OR_CIPHERTEXT');
    }
    throw normalizedStorageError(error);
  }
}

async function withDatabase<T>(operation: (database: IDBDatabase) => Promise<T>): Promise<T> {
  const database = await openDatabase();
  try {
    return await operation(database);
  } finally {
    database.close();
  }
}

async function duplicateCheck(store: IDBObjectStore, packet: OfflineQueuedPacket): Promise<void> {
  const instruction = await requestResult(store.index('instructionId').get(packet.instructionId));
  if (instruction) throw new DuplicateQueueEntryError('INSTRUCTION');
  const ciphertext = await requestResult(store.index('ciphertextHash').get(packet.ciphertextHash));
  if (ciphertext) throw new DuplicateQueueEntryError('CIPHERTEXT');
}

function collectCursorValues<T>(
  request: IDBRequest<IDBCursorWithValue | null>,
  values: Map<string, T>,
): Promise<void> {
  return new Promise((resolve, reject) => {
    request.onerror = () => reject(request.error ?? new Error('INDEXED_DB_CURSOR_FAILED'));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        resolve();
        return;
      }
      const packet = cursor.value as T & { packetId: string };
      values.set(packet.packetId, packet);
      cursor.continue();
    };
  });
}

export class OfflinePaymentQueue {
  async addPacket(packet: OfflineQueuedPacket, lifecycle: LocalPaymentLifecycle): Promise<void> {
    await withDatabase((database) =>
      withTransaction(
        database,
        [PACKETS_STORE, PAYMENTS_STORE],
        'readwrite',
        async (transaction) => {
          const packets = transaction.objectStore(PACKETS_STORE);
          await duplicateCheck(packets, packet);
          try {
            packets.add(packet);
            transaction.objectStore(PAYMENTS_STORE).put(lifecycle);
          } catch (error) {
            if (error instanceof DOMException && error.name === 'ConstraintError') {
              throw new DuplicateQueueEntryError('PACKET_INSTRUCTION_OR_CIPHERTEXT');
            }
            throw error;
          }
        },
      ),
    );
  }

  async getPacket(packetId: string): Promise<OfflineQueuedPacket | undefined> {
    return withDatabase((database) =>
      withTransaction(database, [PACKETS_STORE], 'readonly', async (transaction) =>
        requestResult(transaction.objectStore(PACKETS_STORE).get(packetId)),
      ),
    );
  }

  async listPackets(): Promise<OfflineQueuedPacket[]> {
    const packets = await withDatabase((database) =>
      withTransaction(database, [PACKETS_STORE], 'readonly', async (transaction) =>
        requestResult<OfflineQueuedPacket[]>(transaction.objectStore(PACKETS_STORE).getAll()),
      ),
    );
    return packets.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async updatePacket(packetId: string, status: LocalPacketStatus): Promise<void> {
    await withDatabase((database) =>
      withTransaction(
        database,
        [PACKETS_STORE, PAYMENTS_STORE],
        'readwrite',
        async (transaction) => {
          const packets = transaction.objectStore(PACKETS_STORE);
          const packet = await requestResult<OfflineQueuedPacket | undefined>(
            packets.get(packetId),
          );
          if (!packet) throw new Error('PACKET_NOT_FOUND');
          if (packet.status === status && status === 'TTL_EXPIRED') return;
          assertLocalPacketTransition(packet.status, status);
          packet.status = status;
          packet.updatedAt = new Date().toISOString();
          packets.put(packet);
          const lifecycleStore = transaction.objectStore(PAYMENTS_STORE);
          const lifecycle = await requestResult<LocalPaymentLifecycle | undefined>(
            lifecycleStore.get(packet.instructionId),
          );
          if (lifecycle) {
            if (
              (status === 'TTL_EXPIRED' || status === 'DISCARDED') &&
              lifecycle.status !== 'DISCARDED'
            ) {
              assertLocalPaymentTransition(lifecycle.status, 'DISCARDED');
              lifecycle.status = 'DISCARDED';
            }
            lifecycle.packetStatus = status;
            lifecycle.updatedAt = packet.updatedAt;
            lifecycleStore.put(lifecycle);
          }
        },
      ),
    );
  }

  async updatePacketSync(
    packetId: string,
    update: {
      syncStatus?: import('@syncpay/shared').SyncStatus;
      status?: LocalPacketStatus;
      syncAttempts?: number;
      lastSyncAttempt?: string;
      lastSyncError?: string;
    },
  ): Promise<void> {
    await withDatabase((database) =>
      withTransaction(database, [PACKETS_STORE, PAYMENTS_STORE], 'readwrite', async (transaction) => {
        const packets = transaction.objectStore(PACKETS_STORE);
        const packet = await requestResult<OfflineQueuedPacket | undefined>(packets.get(packetId));
        if (!packet) throw new Error('PACKET_NOT_FOUND');

        // Update sync metadata
        if (update.syncStatus !== undefined) packet.syncStatus = update.syncStatus;
        if (update.syncAttempts !== undefined) packet.syncAttempts = update.syncAttempts;
        if (update.lastSyncAttempt !== undefined) packet.lastSyncAttempt = update.lastSyncAttempt;
        if (update.lastSyncError !== undefined) packet.lastSyncError = update.lastSyncError;

        // Update packet status if provided
        if (update.status !== undefined && update.status !== packet.status) {
          assertLocalPacketTransition(packet.status, update.status);
          packet.status = update.status;

          // Update lifecycle
          const lifecycleStore = transaction.objectStore(PAYMENTS_STORE);
          const lifecycle = await requestResult<LocalPaymentLifecycle | undefined>(
            lifecycleStore.get(packet.instructionId),
          );
          if (lifecycle) {
            if (
              (update.status === 'TTL_EXPIRED' || update.status === 'DISCARDED') &&
              lifecycle.status !== 'DISCARDED'
            ) {
              assertLocalPaymentTransition(lifecycle.status, 'DISCARDED');
              lifecycle.status = 'DISCARDED';
            }
            lifecycle.packetStatus = update.status;
            lifecycle.updatedAt = new Date().toISOString();
            lifecycleStore.put(lifecycle);
          }
        }

        packet.updatedAt = new Date().toISOString();
        packets.put(packet);
      }),
    );
  }

  async deletePacket(packetId: string): Promise<void> {
    await withDatabase((database) =>
      withTransaction(
        database,
        [PACKETS_STORE, PAYMENTS_STORE],
        'readwrite',
        async (transaction) => {
          const packets = transaction.objectStore(PACKETS_STORE);
          const packet = await requestResult<OfflineQueuedPacket | undefined>(
            packets.get(packetId),
          );
          packets.delete(packetId);
          if (packet) transaction.objectStore(PAYMENTS_STORE).delete(packet.instructionId);
        },
      ),
    );
  }

  async expirePacket(packetId: string): Promise<void> {
    await this.updatePacket(packetId, 'TTL_EXPIRED');
  }

  async expireStalePackets(now = Date.now()): Promise<number> {
    return withDatabase((database) =>
      withTransaction(
        database,
        [PACKETS_STORE, PAYMENTS_STORE],
        'readwrite',
        async (transaction) => {
          const packets = transaction.objectStore(PACKETS_STORE);
          const candidates = new Map<string, OfflineQueuedPacket>();
          const byExpiry = collectCursorValues(
            packets
              .index('expiresAt')
              .openCursor(IDBKeyRange.upperBound(new Date(now).toISOString())),
            candidates,
          );
          const byTtl = collectCursorValues(
            packets.index('ttlRemaining').openCursor(IDBKeyRange.upperBound(0)),
            candidates,
          );
          await Promise.all([byExpiry, byTtl]);
          let expired = 0;
          for (const packet of candidates.values()) {
            if (packet.status === 'TTL_EXPIRED' || packet.status === 'UPLOAD_ACKNOWLEDGED')
              continue;
            if (packet.status === 'DISCARDED') continue;
            assertLocalPacketTransition(packet.status, 'TTL_EXPIRED');
            packet.status = 'TTL_EXPIRED';
            packet.updatedAt = new Date(now).toISOString();
            packets.put(packet);
            const lifecycleStore = transaction.objectStore(PAYMENTS_STORE);
            const lifecycle = await requestResult<LocalPaymentLifecycle | undefined>(
              lifecycleStore.get(packet.instructionId),
            );
            if (lifecycle) {
              if (lifecycle.status !== 'DISCARDED') {
                assertLocalPaymentTransition(lifecycle.status, 'DISCARDED');
                lifecycle.status = 'DISCARDED';
              }
              lifecycle.packetStatus = 'TTL_EXPIRED';
              lifecycle.updatedAt = packet.updatedAt;
              lifecycleStore.put(lifecycle);
            }
            expired += 1;
          }
          return expired;
        },
      ),
    );
  }

  async saveConfig(config: OfflinePaymentConfig): Promise<void> {
    await withDatabase((database) =>
      withTransaction(database, [CONFIG_STORE], 'readwrite', async (transaction) => {
        transaction.objectStore(CONFIG_STORE).put({ key: 'current', ...config });
      }),
    );
  }

  async saveLifecycle(lifecycle: LocalPaymentLifecycle): Promise<void> {
    await withDatabase((database) =>
      withTransaction(database, [PAYMENTS_STORE], 'readwrite', async (transaction) => {
        transaction.objectStore(PAYMENTS_STORE).put(lifecycle);
      }),
    );
  }

  async loadConfig(): Promise<OfflinePaymentConfig | undefined> {
    const result = await withDatabase((database) =>
      withTransaction(database, [CONFIG_STORE], 'readonly', async (transaction) =>
        requestResult<(OfflinePaymentConfig & { key: string }) | undefined>(
          transaction.objectStore(CONFIG_STORE).get('current'),
        ),
      ),
    );
    if (!result) return undefined;
    return {
      senderAccountId: result.senderAccountId,
      deviceId: result.deviceId,
      signingKeyId: result.signingKeyId,
      ownerUserId: result.ownerUserId,
      registration: result.registration,
      currency: result.currency,
      rsaKeyId: result.rsaKeyId,
      rsaPublicKeyPem: result.rsaPublicKeyPem,
    };
  }

  async listLifecycle(): Promise<LocalPaymentLifecycle[]> {
    const lifecycles = await withDatabase((database) =>
      withTransaction(database, [PAYMENTS_STORE], 'readonly', async (transaction) =>
        requestResult<LocalPaymentLifecycle[]>(transaction.objectStore(PAYMENTS_STORE).getAll()),
      ),
    );
    return lifecycles.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }
}

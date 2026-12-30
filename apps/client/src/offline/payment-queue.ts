import type {
  LocalPacketStatus,
  LocalPaymentLifecycle,
  OfflineQueuedPacket,
} from '@syncpay/shared';
import type { OfflinePaymentConfig } from '../crypto/payment-crypto.js';
import { assertLocalPacketTransition } from './payment-lifecycle.js';

const DATABASE_NAME = 'syncpay-offline-payment-queue';
const DATABASE_VERSION = 1;
const PACKETS_STORE = 'queuedPackets';
const PAYMENTS_STORE = 'paymentLifecycle';
const CONFIG_STORE = 'offlineConfig';

export class DuplicateQueueEntryError extends Error {
  constructor(field: string) {
    super(`DUPLICATE_${field}`);
    this.name = 'DuplicateQueueEntryError';
  }
}

async function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(PACKETS_STORE)) {
        const packets = database.createObjectStore(PACKETS_STORE, { keyPath: 'packetId' });
        packets.createIndex('instructionId', 'instructionId', { unique: true });
        packets.createIndex('ciphertextHash', 'ciphertextHash', { unique: true });
        packets.createIndex('status', 'status', { unique: false });
        packets.createIndex('expiresAt', 'expiresAt', { unique: false });
        packets.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!database.objectStoreNames.contains(PAYMENTS_STORE)) {
        database.createObjectStore(PAYMENTS_STORE, { keyPath: 'instructionId' });
      }
      if (!database.objectStoreNames.contains(CONFIG_STORE)) {
        database.createObjectStore(CONFIG_STORE, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('INDEXED_DB_OPEN_FAILED'));
    request.onblocked = () => reject(new Error('INDEXED_DB_UPGRADE_BLOCKED'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('INDEXED_DB_TRANSACTION_ABORTED'));
    transaction.onerror = () =>
      reject(transaction.error ?? new Error('INDEXED_DB_TRANSACTION_FAILED'));
  });
}

async function duplicateCheck(store: IDBObjectStore, packet: OfflineQueuedPacket): Promise<void> {
  const instructionRequest = store.index('instructionId').get(packet.instructionId);
  const ciphertextRequest = store.index('ciphertextHash').get(packet.ciphertextHash);
  await Promise.all([
    new Promise<void>((resolve, reject) => {
      instructionRequest.onsuccess = () => {
        if (instructionRequest.result) reject(new DuplicateQueueEntryError('INSTRUCTION'));
        else resolve();
      };
      instructionRequest.onerror = () => reject(instructionRequest.error);
    }),
    new Promise<void>((resolve, reject) => {
      ciphertextRequest.onsuccess = () => {
        if (ciphertextRequest.result) reject(new DuplicateQueueEntryError('CIPHERTEXT'));
        else resolve();
      };
      ciphertextRequest.onerror = () => reject(ciphertextRequest.error);
    }),
  ]);
}

export class OfflinePaymentQueue {
  async addPacket(packet: OfflineQueuedPacket, lifecycle: LocalPaymentLifecycle): Promise<void> {
    const database = await openDatabase();
    const transaction = database.transaction([PACKETS_STORE, PAYMENTS_STORE], 'readwrite');
    const done = transactionDone(transaction);
    void done.catch(() => undefined);
    try {
      const packets = transaction.objectStore(PACKETS_STORE);
      await duplicateCheck(packets, packet);
      packets.add(packet);
      transaction.objectStore(PAYMENTS_STORE).put(lifecycle);
      await done;
    } catch (error) {
      transaction.abort();
      throw error;
    } finally {
      database.close();
    }
  }

  async getPacket(packetId: string): Promise<OfflineQueuedPacket | undefined> {
    const database = await openDatabase();
    const transaction = database.transaction(PACKETS_STORE, 'readonly');
    const result = await new Promise<OfflineQueuedPacket | undefined>((resolve, reject) => {
      const request = transaction.objectStore(PACKETS_STORE).get(packetId);
      request.onsuccess = () => resolve(request.result as OfflineQueuedPacket | undefined);
      request.onerror = () => reject(request.error);
    });
    await transactionDone(transaction);
    database.close();
    return result;
  }

  async listPackets(): Promise<OfflineQueuedPacket[]> {
    const database = await openDatabase();
    const transaction = database.transaction(PACKETS_STORE, 'readonly');
    const result = await new Promise<OfflineQueuedPacket[]>((resolve, reject) => {
      const request = transaction.objectStore(PACKETS_STORE).getAll();
      request.onsuccess = () => resolve(request.result as OfflineQueuedPacket[]);
      request.onerror = () => reject(request.error);
    });
    await transactionDone(transaction);
    database.close();
    return result.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async updatePacket(packetId: string, status: LocalPacketStatus): Promise<void> {
    const database = await openDatabase();
    const transaction = database.transaction([PACKETS_STORE, PAYMENTS_STORE], 'readwrite');
    const done = transactionDone(transaction);
    const store = transaction.objectStore(PACKETS_STORE);
    const packet = await new Promise<OfflineQueuedPacket | undefined>((resolve, reject) => {
      const request = store.get(packetId);
      request.onsuccess = () => resolve(request.result as OfflineQueuedPacket | undefined);
      request.onerror = () => reject(request.error);
    });
    if (!packet) {
      transaction.abort();
      database.close();
      throw new Error('PACKET_NOT_FOUND');
    }
    assertLocalPacketTransition(packet.status, status);
    packet.status = status;
    packet.updatedAt = new Date().toISOString();
    store.put(packet);
    const lifecycleStore = transaction.objectStore(PAYMENTS_STORE);
    const lifecycle = await new Promise<LocalPaymentLifecycle | undefined>((resolve, reject) => {
      const request = lifecycleStore.get(packet.instructionId);
      request.onsuccess = () => resolve(request.result as LocalPaymentLifecycle | undefined);
      request.onerror = () => reject(request.error);
    });
    if (lifecycle) {
      lifecycle.packetStatus = status;
      lifecycle.updatedAt = packet.updatedAt;
      lifecycleStore.put(lifecycle);
    }
    await done;
    database.close();
  }

  async deletePacket(packetId: string): Promise<void> {
    const database = await openDatabase();
    const transaction = database.transaction([PACKETS_STORE, PAYMENTS_STORE], 'readwrite');
    const packets = transaction.objectStore(PACKETS_STORE);
    const packet = await new Promise<OfflineQueuedPacket | undefined>((resolve, reject) => {
      const request = packets.get(packetId);
      request.onsuccess = () => resolve(request.result as OfflineQueuedPacket | undefined);
      request.onerror = () => reject(request.error);
    });
    packets.delete(packetId);
    if (packet) transaction.objectStore(PAYMENTS_STORE).delete(packet.instructionId);
    await transactionDone(transaction);
    database.close();
  }

  async expirePacket(packetId: string): Promise<void> {
    await this.updatePacket(packetId, 'TTL_EXPIRED');
  }

  async expireStalePackets(now = Date.now()): Promise<number> {
    const packets = await this.listPackets();
    let expired = 0;
    for (const packet of packets) {
      if (
        packet.status !== 'TTL_EXPIRED' &&
        packet.status !== 'UPLOAD_ACKNOWLEDGED' &&
        (new Date(packet.expiresAt).getTime() <= now || packet.ttlRemaining <= 0)
      ) {
        await this.expirePacket(packet.packetId);
        expired += 1;
      }
    }
    return expired;
  }

  async saveConfig(config: OfflinePaymentConfig): Promise<void> {
    const database = await openDatabase();
    const transaction = database.transaction(CONFIG_STORE, 'readwrite');
    transaction.objectStore(CONFIG_STORE).put({ key: 'current', ...config });
    await transactionDone(transaction);
    database.close();
  }

  async saveLifecycle(lifecycle: LocalPaymentLifecycle): Promise<void> {
    const database = await openDatabase();
    const transaction = database.transaction(PAYMENTS_STORE, 'readwrite');
    transaction.objectStore(PAYMENTS_STORE).put(lifecycle);
    await transactionDone(transaction);
    database.close();
  }

  async loadConfig(): Promise<OfflinePaymentConfig | undefined> {
    const database = await openDatabase();
    const transaction = database.transaction(CONFIG_STORE, 'readonly');
    const result = await new Promise<(OfflinePaymentConfig & { key: string }) | undefined>(
      (resolve, reject) => {
        const request = transaction.objectStore(CONFIG_STORE).get('current');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      },
    );
    await transactionDone(transaction);
    database.close();
    if (!result) return undefined;
    return {
      senderAccountId: result.senderAccountId,
      deviceId: result.deviceId,
      signingKeyId: result.signingKeyId,
      currency: result.currency,
      rsaKeyId: result.rsaKeyId,
      rsaPublicKeyPem: result.rsaPublicKeyPem,
    };
  }

  async listLifecycle(): Promise<LocalPaymentLifecycle[]> {
    const database = await openDatabase();
    const transaction = database.transaction(PAYMENTS_STORE, 'readonly');
    const result = await new Promise<LocalPaymentLifecycle[]>((resolve, reject) => {
      const request = transaction.objectStore(PAYMENTS_STORE).getAll();
      request.onsuccess = () => resolve(request.result as LocalPaymentLifecycle[]);
      request.onerror = () => reject(request.error);
    });
    await transactionDone(transaction);
    database.close();
    return result.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }
}

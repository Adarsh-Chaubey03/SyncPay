import { generateKeyPairSync } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { LocalPaymentLifecycle, OfflineQueuedPacket } from '@syncpay/shared';
import { OfflinePaymentQueue } from './payment-queue.js';
import { OfflinePaymentCreationService } from './payment-service.js';
import type { OfflinePaymentConfig } from '../crypto/payment-crypto.js';
import {
  assertLocalPacketTransition,
  assertLocalPaymentTransition,
  assertSharedMeshTransition,
  assertSharedPaymentTransition,
  LOCAL_TO_SHARED_PACKET_STATUS,
} from './payment-lifecycle.js';

async function deleteDatabase(name: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error(`DATABASE_DELETE_BLOCKED:${name}`));
  });
}

function packet(id: number): OfflineQueuedPacket {
  const now = new Date().toISOString();
  return {
    packetId: `packet-${id}`,
    instructionId: `instruction-${id}`,
    ciphertextHash: id.toString(16).padStart(64, '0'),
    ciphertextHashVersion: 2,
    encryptedEnvelope: {
      envelopeVersion: 1,
      asymAlgorithm: 'RSA-OAEP-256',
      symAlgorithm: 'AES-256-GCM',
      rsaKeyId: 'rsa-1',
      encryptedAesKeyBase64: 'wrapped',
      ivBase64: 'a'.repeat(16),
      ciphertextBase64: 'ciphertext',
      authTagBase64: 'b'.repeat(24),
      canonicalizationVersion: 1,
    },
    envelopeFingerprint: { algorithm: 'SHA-256', value: 'c'.repeat(64) },
    hopCount: 0,
    ttlRemaining: 3,
    status: 'QUEUED',
    createdAt: now,
    updatedAt: now,
    expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
  };
}

function lifecycle(id: number): LocalPaymentLifecycle {
  const now = new Date().toISOString();
  return {
    instructionId: `instruction-${id}`,
    status: 'QUEUED',
    packetId: `packet-${id}`,
    packetStatus: 'QUEUED',
    createdAt: now,
    updatedAt: now,
  };
}

describe('OfflinePaymentQueue', () => {
  let queue: OfflinePaymentQueue;

  beforeEach(async () => {
    await deleteDatabase('syncpay-offline-payment-queue');
    await deleteDatabase('syncpay-dev-device-keys');
    queue = new OfflinePaymentQueue();
  });

  it('persists and retrieves encrypted packets without plaintext instructions', async () => {
    await queue.addPacket(packet(801), lifecycle(801));
    const stored = await queue.getPacket('packet-801');
    expect(stored?.packetId).toBe('packet-801');
    expect(stored?.instructionId).toBe('instruction-801');
    expect(stored?.ciphertextHash).toBe(
      '0000000000000000000000000000000000000000000000000000000000000321',
    );
    expect(stored?.encryptedEnvelope).toBeDefined();
  });

  it('prevents duplicate instruction and ciphertext entries', async () => {
    await queue.addPacket(packet(802), lifecycle(802));
    await expect(queue.addPacket(packet(802), lifecycle(802))).rejects.toThrow(
      'DUPLICATE_INSTRUCTION',
    );
  });

  it('atomically rejects concurrent instruction and ciphertext duplicates', async () => {
    const first = packet(805);
    const second = { ...packet(806), instructionId: first.instructionId };
    const results = await Promise.allSettled([
      queue.addPacket(first, lifecycle(805)),
      queue.addPacket(second, lifecycle(806)),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);

    const ciphertextDuplicate = { ...packet(807), ciphertextHash: first.ciphertextHash };
    await expect(queue.addPacket(ciphertextDuplicate, lifecycle(807))).rejects.toThrow(
      'DUPLICATE_CIPHERTEXT',
    );
    expect(await queue.listPackets()).toHaveLength(1);
  });

  it('aborts a conflicting primary-key insertion without writing its lifecycle', async () => {
    await queue.addPacket(packet(808), lifecycle(808));
    const collision = { ...packet(809), packetId: 'packet-808' };
    await expect(queue.addPacket(collision, lifecycle(809))).rejects.toThrow(
      'DUPLICATE_PACKET_INSTRUCTION_OR_CIPHERTEXT',
    );
    expect(await queue.listLifecycle()).toHaveLength(1);
    expect(await queue.getPacket('packet-808')).toBeDefined();
  });

  it('updates lifecycle status and deletes packets', async () => {
    await queue.addPacket(packet(803), lifecycle(803));
    await queue.updatePacket('packet-803', 'TRANSMISSION_PENDING');
    expect((await queue.getPacket('packet-803'))?.status).toBe('TRANSMISSION_PENDING');
    await queue.deletePacket('packet-803');
    expect(await queue.getPacket('packet-803')).toBeUndefined();
  });

  it('expires stale packets', async () => {
    const stale = packet(804);
    stale.expiresAt = new Date(Date.now() - 1000).toISOString();
    await queue.addPacket(stale, lifecycle(804));
    await queue.updatePacket(stale.packetId, 'TRANSMISSION_PENDING');
    expect(await queue.expireStalePackets()).toBe(1);
    expect(await queue.expireStalePackets()).toBe(0);
    expect((await queue.getPacket('packet-804'))?.status).toBe('TTL_EXPIRED');
    expect((await queue.listLifecycle())[0]?.status).toBe('DISCARDED');
  });

  it('expires zero-hop packets through the TTL index but leaves acknowledged packets terminal', async () => {
    const noHops = packet(810);
    noHops.ttlRemaining = 0;
    await queue.addPacket(noHops, lifecycle(810));
    const acknowledged = packet(811);
    acknowledged.expiresAt = new Date(Date.now() - 1000).toISOString();
    await queue.addPacket(acknowledged, lifecycle(811));
    await queue.updatePacket(acknowledged.packetId, 'TRANSMISSION_PENDING');
    await queue.updatePacket(acknowledged.packetId, 'UPLOAD_ACKNOWLEDGED');

    expect(await queue.expireStalePackets()).toBe(1);
    expect((await queue.getPacket(noHops.packetId))?.status).toBe('TTL_EXPIRED');
    expect((await queue.getPacket(acknowledged.packetId))?.status).toBe('UPLOAD_ACKNOWLEDGED');
  });

  it('upgrades the existing schema without weakening unique indexes', async () => {
    const legacy = packet(813);
    const legacyRecord: Record<string, unknown> = {
      ...legacy,
      ciphertextHash: 'f'.repeat(64),
      encryptedEnvelope: { ...legacy.encryptedEnvelope, ciphertextBase64: 'AAECAw==' },
    };
    delete legacyRecord.ciphertextHashVersion;
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('syncpay-offline-payment-queue', 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        const packets = database.createObjectStore('queuedPackets', { keyPath: 'packetId' });
        packets.createIndex('instructionId', 'instructionId', { unique: true });
        packets.createIndex('ciphertextHash', 'ciphertextHash', { unique: true });
        packets.createIndex('status', 'status');
        packets.createIndex('expiresAt', 'expiresAt');
        packets.createIndex('createdAt', 'createdAt');
        packets.add(legacyRecord);
        database.createObjectStore('paymentLifecycle', { keyPath: 'instructionId' });
        database.createObjectStore('offlineConfig', { keyPath: 'key' });
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(request.error);
    });
    const migrated = await queue.listPackets();
    expect(migrated[0]).toMatchObject({
      ciphertextHash: '054edec1d0211f624fed0cbca9d4f9400b0e491c43742af2c5b0abebf0c990d8',
      ciphertextHashVersion: 2,
    });
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('syncpay-offline-payment-queue', 4);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const packets = database.transaction('queuedPackets').objectStore('queuedPackets');
    expect(packets.index('instructionId').unique).toBe(true);
    expect(packets.index('ciphertextHash').unique).toBe(true);
    expect(packets.indexNames.contains('ttlRemaining')).toBe(true);
    expect(packets.indexNames.contains('syncStatus')).toBe(false);
    database.close();
  });

  it('reports unavailable IndexedDB and storage quota failures explicitly', async () => {
    const originalIndexedDb = globalThis.indexedDB;
    Object.defineProperty(globalThis, 'indexedDB', { value: undefined, configurable: true });
    await expect(queue.listPackets()).rejects.toThrow('INDEXED_DB_UNAVAILABLE');
    Object.defineProperty(globalThis, 'indexedDB', {
      value: originalIndexedDb,
      configurable: true,
    });

    const originalAdd = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function () {
      throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
    };
    try {
      await expect(queue.addPacket(packet(812), lifecycle(812))).rejects.toThrow(
        'STORAGE_QUOTA_EXCEEDED',
      );
    } finally {
      IDBObjectStore.prototype.add = originalAdd;
    }
  });

  it('enforces local and shared lifecycle transitions and makes state mappings explicit', () => {
    expect(() => assertLocalPacketTransition('QUEUED', 'UPLOAD_ACKNOWLEDGED')).toThrow(
      'INVALID_LOCAL_PACKET_TRANSITION',
    );
    expect(() => assertLocalPaymentTransition('QUEUED', 'SIGNED')).toThrow(
      'INVALID_LOCAL_PAYMENT_TRANSITION',
    );
    expect(() => assertSharedMeshTransition('INJECTED', 'UPLOAD_ACKNOWLEDGED')).toThrow(
      'INVALID_SHARED_MESH_TRANSITION',
    );
    expect(() => assertSharedPaymentTransition('CREATED', 'QUEUED')).toThrow(
      'INVALID_SHARED_PAYMENT_TRANSITION',
    );
    expect(LOCAL_TO_SHARED_PACKET_STATUS.QUEUED).toBeUndefined();
    expect(LOCAL_TO_SHARED_PACKET_STATUS.UPLOAD_ACKNOWLEDGED).toBe('UPLOAD_ACKNOWLEDGED');
  });

  it('creates an encrypted payment fully offline', async () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const config: OfflinePaymentConfig = {
      senderAccountId: 'sender-account',
      deviceId: 'offline-test-device',
      signingKeyId: 'offline-test-key',
      currency: 'INR',
      rsaKeyId: 'rsa-test',
      rsaPublicKeyPem: rsa.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    };
    await queue.saveConfig(config);
    expect(await queue.loadConfig()).toEqual(config);
    const service = new OfflinePaymentCreationService(queue);
    const created = await service.create(
      {
        senderAccountId: config.senderAccountId,
        recipientAccountId: 'recipient-account',
        amountMinorText: '250',
        currency: 'INR',
        ttlSeconds: 60,
      },
      config,
    );
    const remainingTtlMs =
      Date.parse(created.packet.expiresAt) - Date.parse(created.packet.createdAt);
    expect(remainingTtlMs).toBeGreaterThan(55_000);
    expect(remainingTtlMs).toBeLessThanOrEqual(60_000);
    expect(created.packet.encryptedEnvelope.ciphertextBase64).not.toContain('recipient-account');
    expect(created.lifecycle.status).toBe('QUEUED');
    expect((await queue.getPacket(created.packet.packetId))?.status).toBe('QUEUED');
  });

  it('registers only the public key and persists registration after success', async () => {
    const config: OfflinePaymentConfig = {
      senderAccountId: 'sender-account',
      deviceId: 'registration-device',
      signingKeyId: 'registration-key',
      currency: 'INR',
    };
    let requestBody = '';
    const registered = await new OfflinePaymentCreationService(queue).registerDevice(
      config,
      'user-demo',
      'http://localhost:4000/',
      async (_url, init) => {
        requestBody = init?.body as string;
        return {
          ok: true,
          status: 201,
          json: async () => ({ deviceId: config.deviceId, status: 'ACTIVE' }),
        } as Response;
      },
    );
    expect(requestBody).not.toContain('privateJwk');
    expect(requestBody).not.toContain('"d"');
    expect(JSON.parse(requestBody)).toMatchObject({
      deviceId: config.deviceId,
      ownerUserId: 'user-demo',
      keyId: config.signingKeyId,
    });
    expect(registered.registration?.deviceId).toBe(config.deviceId);
    expect(await queue.loadConfig()).toEqual(registered);
    expect(
      await new OfflinePaymentCreationService(queue).hasCurrentDeviceRegistration(registered),
    ).toBe(true);
  });

  it('does not persist failed registration and retries with the same local identity', async () => {
    const config: OfflinePaymentConfig = {
      senderAccountId: 'sender-account',
      deviceId: 'retry-registration-device',
      signingKeyId: 'retry-registration-key',
      currency: 'INR',
    };
    const service = new OfflinePaymentCreationService(queue);
    let firstBody = '';
    await expect(
      service.registerDevice(config, 'user-demo', 'http://localhost:4000', async (_url, init) => {
        firstBody = init?.body as string;
        return { ok: false, status: 503 } as Response;
      }),
    ).rejects.toThrow('DEVICE_REGISTRATION_FAILED:503');
    expect(await queue.loadConfig()).toBeUndefined();
    const registered = await service.registerDevice(
      config,
      'user-demo',
      'http://localhost:4000',
      async (_url, init) => {
        expect(init?.body).toBe(firstBody);
        return {
          ok: true,
          status: 201,
          json: async () => ({ deviceId: config.deviceId, status: 'ACTIVE' }),
        } as Response;
      },
    );
    expect(registered.registration).toBeDefined();
  });
});

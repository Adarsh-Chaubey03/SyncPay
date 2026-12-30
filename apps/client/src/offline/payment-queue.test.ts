import { generateKeyPairSync } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { LocalPaymentLifecycle, OfflineQueuedPacket } from '@syncpay/shared';
import { OfflinePaymentQueue } from './payment-queue.js';
import { OfflinePaymentCreationService } from './payment-service.js';
import type { OfflinePaymentConfig } from '../crypto/payment-crypto.js';

function packet(id: number): OfflineQueuedPacket {
  const now = new Date().toISOString();
  return {
    packetId: `packet-${id}`,
    instructionId: `instruction-${id}`,
    ciphertextHash: id.toString(16).padStart(64, '0'),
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

  beforeEach(() => {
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
    expect(await queue.expireStalePackets()).toBeGreaterThanOrEqual(1);
    expect((await queue.getPacket('packet-804'))?.status).toBe('TTL_EXPIRED');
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
      },
      config,
    );
    expect(created.packet.encryptedEnvelope.ciphertextBase64).not.toContain('recipient-account');
    expect(created.lifecycle.status).toBe('QUEUED');
    expect((await queue.getPacket(created.packet.packetId))?.status).toBe('QUEUED');
  });
});

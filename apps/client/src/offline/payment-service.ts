import type {
  LocalPaymentLifecycle,
  OfflineQueuedPacket,
  SignedPaymentInstruction,
} from '@syncpay/shared';
import {
  encryptSignedInstruction,
  loadPrivateKey,
  signInstruction,
  verifyInstruction,
  generateEd25519Identity,
  savePrivateKey,
  exportEd25519PublicPem,
} from '../crypto/device-crypto.js';
import {
  computeCiphertextHash,
  computeEnvelopeFingerprint,
  createCanonicalInstruction,
  validateSignedInstruction,
  type OfflinePaymentConfig,
  type PaymentInput,
} from '../crypto/payment-crypto.js';
import { OfflinePaymentQueue } from './payment-queue.js';
import { assertLocalPaymentTransition } from './payment-lifecycle.js';

export type CreatePaymentResult = {
  lifecycle: LocalPaymentLifecycle;
  packet: OfflineQueuedPacket;
};

export class OfflinePaymentCreationService {
  constructor(private readonly queue = new OfflinePaymentQueue()) {}

  async ensureLocalIdentity(config: OfflinePaymentConfig): Promise<{
    privateKey: CryptoKey;
    publicKeyPem: string;
  }> {
    let privateKey = await loadPrivateKey(config.deviceId);
    if (!privateKey) {
      const pair = await generateEd25519Identity();
      await savePrivateKey(config.deviceId, pair.privateJwk);
      privateKey = pair.privateKey;
    }
    const pair = await loadPrivateKey(config.deviceId);
    if (!pair) throw new Error('LOCAL_SIGNING_IDENTITY_UNAVAILABLE');
    const publicKey = await crypto.subtle.importKey(
      'jwk',
      await this.exportPublicJwk(config.deviceId),
      { name: 'Ed25519' },
      true,
      ['verify'],
    );
    const publicKeyPem = await exportEd25519PublicPem(publicKey);
    return { privateKey, publicKeyPem };
  }

  private async exportPublicJwk(deviceId: string): Promise<JsonWebKey> {
    const jwkStore = await new Promise<JsonWebKey | undefined>((resolve, reject) => {
      const request = indexedDB.open('syncpay-dev-device-keys', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('devices');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const transaction = request.result.transaction('devices', 'readonly');
        const getRequest = transaction.objectStore('devices').get(deviceId);
        getRequest.onsuccess = () => resolve(getRequest.result as JsonWebKey | undefined);
        getRequest.onerror = () => reject(getRequest.error);
      };
    });
    if (!jwkStore) throw new Error('LOCAL_SIGNING_IDENTITY_UNAVAILABLE');
    const publicJwk = {
      kty: jwkStore.kty,
      crv: jwkStore.crv,
      x: jwkStore.x,
    };
    return publicJwk;
  }

  async create(input: PaymentInput, config: OfflinePaymentConfig): Promise<CreatePaymentResult> {
    if (!config.rsaPublicKeyPem || !config.rsaKeyId) {
      throw new Error('OFFLINE_CRYPTO_CONFIG_REQUIRED');
    }
    if (!config.deviceId || !config.signingKeyId || !config.senderAccountId) {
      throw new Error('LOCAL_ACCOUNT_CONFIG_REQUIRED');
    }
    const canonical = createCanonicalInstruction({
      ...input,
      senderAccountId: config.senderAccountId,
      currency: config.currency,
      ttlSeconds: input.ttlSeconds,
    });
    const now = new Date().toISOString();
    let lifecycle: LocalPaymentLifecycle = {
      instructionId: canonical.instructionId,
      status: 'CREATED',
      createdAt: now,
      updatedAt: now,
    };
    const identity = await this.ensureLocalIdentity(config);

    let signed: SignedPaymentInstruction;
    try {
      signed = await signInstruction(
        canonical,
        config.deviceId,
        config.signingKeyId,
        identity.privateKey,
      );
      lifecycle = { ...lifecycle, status: 'SIGNED', updatedAt: new Date().toISOString() };
      assertLocalPaymentTransition('CREATED', 'SIGNED');
      await this.queue.saveLifecycle(lifecycle);
    } catch {
      lifecycle = { ...lifecycle, status: 'DISCARDED', updatedAt: new Date().toISOString() };
      await this.queue.saveLifecycle(lifecycle);
      throw new Error('LOCAL_SIGNING_FAILED');
    }

    validateSignedInstruction(signed);
    const publicKey = await crypto.subtle.importKey(
      'jwk',
      await this.exportPublicJwk(config.deviceId),
      { name: 'Ed25519' },
      true,
      ['verify'],
    );
    if (!(await verifyInstruction(signed, publicKey))) {
      lifecycle = { ...lifecycle, status: 'DISCARDED', updatedAt: new Date().toISOString() };
      await this.queue.saveLifecycle(lifecycle);
      throw new Error('LOCAL_SIGNATURE_VERIFICATION_FAILED');
    }

    let envelope;
    try {
      envelope = await encryptSignedInstruction(signed, config.rsaPublicKeyPem, config.rsaKeyId);
      lifecycle = { ...lifecycle, status: 'ENCRYPTED', updatedAt: new Date().toISOString() };
      assertLocalPaymentTransition('SIGNED', 'ENCRYPTED');
      await this.queue.saveLifecycle(lifecycle);
    } catch {
      lifecycle = { ...lifecycle, status: 'DISCARDED', updatedAt: new Date().toISOString() };
      await this.queue.saveLifecycle(lifecycle);
      throw new Error('LOCAL_ENCRYPTION_FAILED');
    }

    const fingerprint = await computeEnvelopeFingerprint(envelope);
    const calculatedAgain = await computeEnvelopeFingerprint(envelope);
    if (fingerprint.value !== calculatedAgain.value) {
      throw new Error('LOCAL_FINGERPRINT_VERIFICATION_FAILED');
    }
    const ciphertextHash = await computeCiphertextHash(envelope);
    if (!/^[a-f0-9]{64}$/.test(ciphertextHash)) {
      throw new Error('LOCAL_CIPHERTEXT_HASH_FAILED');
    }

    const createdAt = new Date().toISOString();
    const packet: OfflineQueuedPacket = {
      packetId: `packet-${canonical.instructionId}`,
      instructionId: canonical.instructionId,
      ciphertextHash,
      encryptedEnvelope: envelope,
      envelopeFingerprint: fingerprint,
      hopCount: 0,
      ttlRemaining: 3,
      status: 'QUEUED',
      createdAt,
      updatedAt: createdAt,
      expiresAt: canonical.expiresAt,
    };
    lifecycle = {
      ...lifecycle,
      status: 'QUEUED',
      packetId: packet.packetId,
      packetStatus: 'QUEUED',
      updatedAt: createdAt,
    };
    assertLocalPaymentTransition('ENCRYPTED', 'QUEUED');

    try {
      await this.queue.addPacket(packet, lifecycle);
    } catch (error) {
      lifecycle = {
        ...lifecycle,
        status: 'DISCARDED',
        packetStatus: 'DISCARDED',
        updatedAt: new Date().toISOString(),
      };
      await this.queue.saveLifecycle(lifecycle);
      throw error;
    }
    return { lifecycle, packet };
  }

  async getQueueStatus(): Promise<{
    packets: OfflineQueuedPacket[];
    lifecycle: LocalPaymentLifecycle[];
  }> {
    await this.queue.expireStalePackets();
    return {
      packets: await this.queue.listPackets(),
      lifecycle: await this.queue.listLifecycle(),
    };
  }
}

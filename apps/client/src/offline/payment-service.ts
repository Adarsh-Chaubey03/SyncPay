import {
  DEFAULT_MESH_TTL,
  type LocalPaymentLifecycle,
  type OfflineQueuedPacket,
  type SignedPaymentInstruction,
} from '@syncpay/shared';
import {
  encryptSignedInstruction,
  loadPrivateKey,
  signInstruction,
  verifyInstruction,
  generateEd25519Identity,
  savePrivateKey,
  exportEd25519PublicPem,
  loadPublicKey,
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

export type DeviceRegistrationState = NonNullable<OfflinePaymentConfig['registration']>;

export type DeviceRegistrationResponse = {
  deviceId: string;
  status: 'ACTIVE';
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
    const publicKey = await loadPublicKey(config.deviceId);
    const publicKeyPem = await exportEd25519PublicPem(publicKey);
    return { privateKey, publicKeyPem };
  }

  async registerDevice(
    config: OfflinePaymentConfig,
    ownerUserId: string,
    apiBaseUrl: string,
    fetcher: typeof fetch = fetch,
  ): Promise<OfflinePaymentConfig> {
    const normalizedOwnerUserId = ownerUserId.trim();
    const baseUrl = apiBaseUrl.replace(/\/$/, '');
    if (!normalizedOwnerUserId) throw new Error('DEVICE_OWNER_USER_ID_REQUIRED');
    if (!baseUrl) throw new Error('VITE_API_BASE_URL is required for device registration.');
    if (!config.deviceId) throw new Error('LOCAL_DEVICE_ID_REQUIRED');
    const signingKeyId = config.signingKeyId || `key-${config.deviceId}`;
    const identity = await this.ensureLocalIdentity({ ...config, signingKeyId });
    const fingerprint = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(identity.publicKeyPem),
    );
    const publicKeyFingerprint = Array.from(new Uint8Array(fingerprint), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    const response = await fetcher(`${baseUrl}/api/devices/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: config.deviceId,
        ownerUserId: normalizedOwnerUserId,
        bridgeEnabled: false,
        publicKeyPem: identity.publicKeyPem,
        keyId: signingKeyId,
      }),
    });
    if (!response.ok) {
      throw new Error(`DEVICE_REGISTRATION_FAILED:${response.status}`);
    }
    const registered = (await response.json()) as DeviceRegistrationResponse;
    if (registered.deviceId !== config.deviceId || registered.status !== 'ACTIVE') {
      throw new Error('INVALID_DEVICE_REGISTRATION_RESPONSE');
    }
    const updatedConfig: OfflinePaymentConfig = {
      ...config,
      ownerUserId: normalizedOwnerUserId,
      signingKeyId,
      registration: {
        deviceId: registered.deviceId,
        ownerUserId: normalizedOwnerUserId,
        signingKeyId,
        publicKeyFingerprint,
        registeredAt: new Date().toISOString(),
      },
    };
    await this.queue.saveConfig(updatedConfig);
    return updatedConfig;
  }

  async hasCurrentDeviceRegistration(config: OfflinePaymentConfig): Promise<boolean> {
    const registration = config.registration;
    if (
      !registration ||
      registration.deviceId !== config.deviceId ||
      registration.ownerUserId !== config.ownerUserId ||
      registration.signingKeyId !== config.signingKeyId
    ) {
      return false;
    }
    if (!(await loadPrivateKey(config.deviceId))) return false;
    const publicKeyPem = await exportEd25519PublicPem(await loadPublicKey(config.deviceId));
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(publicKeyPem));
    const fingerprint = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    return fingerprint === registration.publicKeyFingerprint;
  }

  async create(input: PaymentInput, config: OfflinePaymentConfig): Promise<CreatePaymentResult> {
    if (!config.rsaPublicKeyPem || !config.rsaKeyId) {
      throw new Error('OFFLINE_CRYPTO_CONFIG_REQUIRED');
    }
    if (!config.deviceId || !config.signingKeyId || !config.senderAccountId) {
      throw new Error('LOCAL_ACCOUNT_CONFIG_REQUIRED');
    }
    const ttlSeconds = input.ttlSeconds;
    const canonical = createCanonicalInstruction(
      {
        ...input,
        senderAccountId: config.senderAccountId,
        currency: config.currency,
      },
      ttlSeconds,
    );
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
    } catch (error) {
      lifecycle = { ...lifecycle, status: 'DISCARDED', updatedAt: new Date().toISOString() };
      await this.queue.saveLifecycle(lifecycle);
      throw error;
    }

    validateSignedInstruction(signed);
    const publicKey = await loadPublicKey(config.deviceId);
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
    } catch (error) {
      lifecycle = { ...lifecycle, status: 'DISCARDED', updatedAt: new Date().toISOString() };
      await this.queue.saveLifecycle(lifecycle);
      throw error;
    }

    const fingerprint = await computeEnvelopeFingerprint(envelope);
    const ciphertextHash = await computeCiphertextHash(envelope);
    if (!/^[a-f0-9]{64}$/.test(ciphertextHash)) {
      throw new Error('LOCAL_CIPHERTEXT_HASH_FAILED');
    }

    const createdAt = new Date().toISOString();
    const packet: OfflineQueuedPacket = {
      packetId: `packet-${canonical.instructionId}`,
      instructionId: canonical.instructionId,
      signingDeviceId: config.deviceId,
      ciphertextHash,
      ciphertextHashVersion: 2,
      encryptedEnvelope: envelope,
      envelopeFingerprint: fingerprint,
      hopCount: 0,
      ttlRemaining: DEFAULT_MESH_TTL,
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

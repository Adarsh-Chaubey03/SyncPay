import {
  createCipheriv,
  createDecipheriv,
  createHash,
  publicEncrypt,
  privateDecrypt,
  randomBytes,
  type KeyObject,
  constants,
} from 'node:crypto';
import type { EncryptedEnvelope, EnvelopeFingerprint } from '@syncpay/shared';

export const ENVELOPE_VERSION = 1 as const;
export const MAX_ENVELOPE_PAYLOAD_BYTES = 64 * 1024;

function base64(value: Buffer): string {
  return value.toString('base64');
}

export function computeEnvelopeFingerprint(envelope: EncryptedEnvelope): EnvelopeFingerprint {
  const canonical = JSON.stringify({
    envelopeVersion: envelope.envelopeVersion,
    asymAlgorithm: envelope.asymAlgorithm,
    symAlgorithm: envelope.symAlgorithm,
    rsaKeyId: envelope.rsaKeyId,
    encryptedAesKeyBase64: envelope.encryptedAesKeyBase64,
    ivBase64: envelope.ivBase64,
    ciphertextBase64: envelope.ciphertextBase64,
    authTagBase64: envelope.authTagBase64,
    canonicalizationVersion: envelope.canonicalizationVersion,
  });
  return {
    algorithm: 'SHA-256',
    value: createHash('sha256').update(canonical, 'utf8').digest('hex'),
  };
}

export function encryptSignedInstruction(
  payload: Buffer,
  rsaPublicKey: KeyObject,
  rsaKeyId: string,
): EncryptedEnvelope {
  if (payload.length > MAX_ENVELOPE_PAYLOAD_BYTES) throw new Error('PAYLOAD_TOO_LARGE');
  const aesKey = randomBytes(32);
  const iv = randomBytes(12);
  const aad = Buffer.from(
    JSON.stringify({
      envelopeVersion: ENVELOPE_VERSION,
      asymAlgorithm: 'RSA-OAEP-256',
      symAlgorithm: 'AES-256-GCM',
      rsaKeyId,
      canonicalizationVersion: 1,
    }),
  );
  const cipher = createCipheriv('aes-256-gcm', aesKey, iv);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(payload), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const encryptedAesKey = publicEncrypt(
    { key: rsaPublicKey, oaepHash: 'sha256', padding: constants.RSA_PKCS1_OAEP_PADDING },
    aesKey,
  );
  return {
    envelopeVersion: ENVELOPE_VERSION,
    asymAlgorithm: 'RSA-OAEP-256',
    symAlgorithm: 'AES-256-GCM',
    rsaKeyId,
    encryptedAesKeyBase64: base64(encryptedAesKey),
    ivBase64: base64(iv),
    ciphertextBase64: base64(ciphertext),
    authTagBase64: base64(authTag),
    canonicalizationVersion: 1,
  };
}

export function validateEnvelope(envelope: EncryptedEnvelope): void {
  if (envelope.envelopeVersion !== ENVELOPE_VERSION)
    throw new Error('UNSUPPORTED_ENVELOPE_VERSION');
  if (envelope.asymAlgorithm !== 'RSA-OAEP-256')
    throw new Error('UNSUPPORTED_ASYMMETRIC_ALGORITHM');
  if (envelope.symAlgorithm !== 'AES-256-GCM') throw new Error('UNSUPPORTED_SYMMETRIC_ALGORITHM');
  if (envelope.canonicalizationVersion !== 1)
    throw new Error('UNSUPPORTED_CANONICALIZATION_VERSION');
  if (!envelope.rsaKeyId || envelope.rsaKeyId.length > 128) throw new Error('INVALID_RSA_KEY_ID');
  const iv = Buffer.from(envelope.ivBase64, 'base64');
  const tag = Buffer.from(envelope.authTagBase64, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertextBase64, 'base64');
  const encryptedKey = Buffer.from(envelope.encryptedAesKeyBase64, 'base64');
  if (iv.length !== 12) throw new Error('INVALID_IV_LENGTH');
  if (tag.length !== 16) throw new Error('INVALID_AUTH_TAG_LENGTH');
  if (encryptedKey.length !== 256) throw new Error('INVALID_ENCRYPTED_KEY_FORMAT');
  if (ciphertext.length === 0 || ciphertext.length > MAX_ENVELOPE_PAYLOAD_BYTES) {
    throw new Error('INVALID_CIPHERTEXT_LENGTH');
  }
  for (const value of [
    envelope.ivBase64,
    envelope.authTagBase64,
    envelope.ciphertextBase64,
    envelope.encryptedAesKeyBase64,
  ]) {
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw new Error('INVALID_ENVELOPE_BASE64');
  }
}

export function decryptEnvelope(envelope: EncryptedEnvelope, rsaPrivateKey: KeyObject): Buffer {
  validateEnvelope(envelope);
  let aesKey: Buffer;
  try {
    aesKey = privateDecrypt(
      { key: rsaPrivateKey, oaepHash: 'sha256', padding: constants.RSA_PKCS1_OAEP_PADDING },
      Buffer.from(envelope.encryptedAesKeyBase64, 'base64'),
    );
  } catch {
    throw new Error('AUTHENTICATION_FAILED');
  }
  if (aesKey.length !== 32) throw new Error('INVALID_AES_KEY');
  const aad = Buffer.from(
    JSON.stringify({
      envelopeVersion: ENVELOPE_VERSION,
      asymAlgorithm: 'RSA-OAEP-256',
      symAlgorithm: 'AES-256-GCM',
      rsaKeyId: envelope.rsaKeyId,
      canonicalizationVersion: 1,
    }),
  );
  const decipher = createDecipheriv(
    'aes-256-gcm',
    aesKey,
    Buffer.from(envelope.ivBase64, 'base64'),
  );
  decipher.setAAD(aad);
  decipher.setAuthTag(Buffer.from(envelope.authTagBase64, 'base64'));
  try {
    return Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertextBase64, 'base64')),
      decipher.final(),
    ]);
  } catch {
    throw new Error('AUTHENTICATION_FAILED');
  }
}

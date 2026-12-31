import type {
  CanonicalPaymentInstruction,
  EncryptedEnvelope,
  SignedPaymentInstruction,
} from '@syncpay/shared';

type Ed25519Subtle = {
  generateKey(
    algorithm: { name: 'Ed25519' },
    extractable: boolean,
    usages: ['sign', 'verify'],
  ): Promise<CryptoKeyPair>;
  sign(algorithm: { name: 'Ed25519' }, key: CryptoKey, data: BufferSource): Promise<ArrayBuffer>;
  exportKey(format: 'pkcs8' | 'spki', key: CryptoKey): Promise<ArrayBuffer>;
};

const subtle = globalThis.crypto.subtle as unknown as Ed25519Subtle & SubtleCrypto;
const DEVICE_KEY_DATABASE = 'syncpay-dev-device-keys';
const DEVICE_KEY_STORE = 'devices';

function u32(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value);
  return out;
}

function encodeField(value: string): Uint8Array {
  const bytes = new TextEncoder().encode(value);
  if (bytes.length === 0 || bytes.length > 512) throw new Error('INVALID_CANONICAL_FIELD');
  const out = new Uint8Array(4 + bytes.length);
  out.set(u32(bytes.length), 0);
  out.set(bytes, 4);
  return out;
}

export function canonicalizeInstruction(instruction: CanonicalPaymentInstruction): Uint8Array {
  if (instruction.canonicalizationVersion !== 1)
    throw new Error('UNSUPPORTED_CANONICALIZATION_VERSION');
  if (
    !instruction.instructionId ||
    !instruction.senderAccountId ||
    !instruction.recipientAccountId ||
    instruction.senderAccountId === instruction.recipientAccountId ||
    instruction.instructionId.length > 512 ||
    instruction.senderAccountId.length > 512 ||
    instruction.recipientAccountId.length > 512 ||
    !Number.isSafeInteger(instruction.amountMinor) ||
    instruction.amountMinor <= 0 ||
    !/^[A-Z]{3}$/.test(instruction.currency) ||
    instruction.nonce.length < 16 ||
    instruction.nonce.length > 128
  ) {
    throw new Error('INVALID_CANONICAL_INSTRUCTION');
  }
  const expiresAt = new Date(instruction.expiresAt);
  if (Number.isNaN(expiresAt.getTime()) || expiresAt.toISOString() !== instruction.expiresAt) {
    throw new Error('INVALID_CANONICAL_EXPIRY');
  }
  const fields = [
    instruction.instructionId,
    instruction.senderAccountId,
    instruction.recipientAccountId,
    String(instruction.amountMinor),
    instruction.currency,
    instruction.nonce,
    instruction.expiresAt,
    String(instruction.canonicalizationVersion),
  ];
  const length = fields.reduce((sum, field) => sum + 4 + new TextEncoder().encode(field).length, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  for (const field of fields) {
    const encoded = encodeField(field);
    result.set(encoded, offset);
    offset += encoded.length;
  }
  return result;
}

export function generateNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export async function generateEd25519Identity(): Promise<
  CryptoKeyPair & { privateJwk: JsonWebKey }
> {
  const pair = await subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const privateJwk = await subtle.exportKey('jwk', pair.privateKey);
  return { ...pair, privateJwk };
}

function openDeviceKeyDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') throw new Error('INDEXED_DB_UNAVAILABLE');
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DEVICE_KEY_DATABASE, 1);
    let settled = false;
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(DEVICE_KEY_STORE)) {
        request.result.createObjectStore(DEVICE_KEY_STORE);
      }
    };
    request.onerror = () => {
      if (settled) return;
      settled = true;
      reject(request.error ?? new Error('DEVICE_KEY_DB_OPEN_FAILED'));
    };
    request.onblocked = () => {
      if (settled) return;
      settled = true;
      reject(new Error('DEVICE_KEY_DB_UPGRADE_BLOCKED'));
    };
    request.onsuccess = () => {
      if (settled) {
        request.result.close();
        return;
      }
      settled = true;
      resolve(request.result);
    };
  });
}

function waitForTransaction(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('DEVICE_KEY_DB_TRANSACTION_ABORTED'));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('DEVICE_KEY_DB_REQUEST_FAILED'));
  });
}

function normalizedKeyStorageError(error: unknown): unknown {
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

async function loadPrivateJwk(deviceId: string): Promise<JsonWebKey | undefined> {
  const database = await openDeviceKeyDatabase();
  try {
    const transaction = database.transaction(DEVICE_KEY_STORE, 'readonly');
    const done = waitForTransaction(transaction);
    void done.catch(() => undefined);
    const jwk = await requestResult<JsonWebKey | undefined>(
      transaction.objectStore(DEVICE_KEY_STORE).get(deviceId),
    );
    await done;
    return jwk;
  } finally {
    database.close();
  }
}

export async function savePrivateKey(deviceId: string, privateJwk: JsonWebKey): Promise<void> {
  const database = await openDeviceKeyDatabase();
  try {
    const transaction = database.transaction(DEVICE_KEY_STORE, 'readwrite');
    const done = waitForTransaction(transaction);
    void done.catch(() => undefined);
    transaction.objectStore(DEVICE_KEY_STORE).put(privateJwk, deviceId);
    await done;
  } catch (error) {
    throw normalizedKeyStorageError(error);
  } finally {
    database.close();
  }
}

export async function loadPrivateKey(deviceId: string): Promise<CryptoKey | undefined> {
  const jwk = await loadPrivateJwk(deviceId);
  if (!jwk) return undefined;
  return subtle.importKey('jwk', jwk, { name: 'Ed25519' }, false, ['sign']);
}

export async function loadPublicKey(deviceId: string): Promise<CryptoKey> {
  const jwk = await loadPrivateJwk(deviceId);
  if (!jwk?.x || !jwk.crv || !jwk.kty) throw new Error('LOCAL_SIGNING_IDENTITY_UNAVAILABLE');
  return subtle.importKey(
    'jwk',
    { kty: jwk.kty, crv: jwk.crv, x: jwk.x },
    { name: 'Ed25519' },
    true,
    ['verify'],
  );
}

export async function exportEd25519PublicPem(publicKey: CryptoKey): Promise<string> {
  const spki = await subtle.exportKey('spki', publicKey);
  const base64 = btoa(String.fromCharCode(...new Uint8Array(spki)));
  const lines = base64.match(/.{1,64}/g)?.join('\n') ?? base64;
  return `-----BEGIN PUBLIC KEY-----\n${lines}\n-----END PUBLIC KEY-----\n`;
}

export async function signInstruction(
  instruction: CanonicalPaymentInstruction,
  signingDeviceId: string,
  signingKeyId: string,
  privateKey: CryptoKey,
): Promise<SignedPaymentInstruction> {
  const signature = await subtle.sign(
    { name: 'Ed25519' },
    privateKey,
    canonicalizeInstruction(instruction).slice().buffer,
  );
  const signedAt = new Date().toISOString();
  return {
    ...instruction,
    signingDeviceId,
    signingKeyId,
    signedAt,
    signatureBase64: btoa(String.fromCharCode(...new Uint8Array(signature))),
  };
}

function pemToBytes(pem: string): Uint8Array<ArrayBuffer> {
  const base64 = pem
    .replace('-----BEGIN PUBLIC KEY-----', '')
    .replace('-----END PUBLIC KEY-----', '')
    .replace(/\s/g, '');
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export async function encryptSignedInstruction(
  instruction: SignedPaymentInstruction,
  rsaPublicKeyPem: string,
  rsaKeyId: string,
): Promise<EncryptedEnvelope> {
  const rsaPublicKey = await subtle.importKey(
    'spki',
    pemToBytes(rsaPublicKeyPem),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['encrypt'],
  );
  const aesKey = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = new TextEncoder()
    .encode(
      JSON.stringify({
        envelopeVersion: 1,
        asymAlgorithm: 'RSA-OAEP-256',
        symAlgorithm: 'AES-256-GCM',
        rsaKeyId,
        canonicalizationVersion: 1,
      }),
    )
    .slice().buffer;
  const payload = new TextEncoder().encode(JSON.stringify(instruction)).slice().buffer;
  const encrypted = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
    aesKey,
    payload,
  );
  const encryptedBytes = new Uint8Array(encrypted);
  const ciphertext = encryptedBytes.slice(0, encryptedBytes.length - 16);
  const authTag = encryptedBytes.slice(encryptedBytes.length - 16);
  const rawAesKey = await subtle.exportKey('raw', aesKey);
  const wrappedAesKey = await subtle.encrypt({ name: 'RSA-OAEP' }, rsaPublicKey, rawAesKey);
  const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

  return {
    envelopeVersion: 1,
    asymAlgorithm: 'RSA-OAEP-256',
    symAlgorithm: 'AES-256-GCM',
    rsaKeyId,
    encryptedAesKeyBase64: toBase64(new Uint8Array(wrappedAesKey)),
    ivBase64: toBase64(iv),
    ciphertextBase64: toBase64(ciphertext),
    authTagBase64: toBase64(authTag),
    canonicalizationVersion: 1,
  };
}

export async function verifyInstruction(
  instruction: SignedPaymentInstruction,
  publicKey: CryptoKey,
): Promise<boolean> {
  const signature = Uint8Array.from(atob(instruction.signatureBase64), (character) =>
    character.charCodeAt(0),
  );
  return subtle.verify(
    { name: 'Ed25519' },
    publicKey,
    signature,
    canonicalizeInstruction(instruction).slice().buffer,
  );
}

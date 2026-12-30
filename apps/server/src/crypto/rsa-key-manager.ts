import {
  generateKeyPairSync,
  createPrivateKey,
  createPublicKey,
  type KeyObject,
} from 'node:crypto';
import type { ServerEnvironment } from '../config/env.js';

export type RsaKeyManager = {
  keyId: string;
  privateKey: KeyObject;
  publicKey: KeyObject;
  publicKeyPem: string;
};

export function loadRsaKeyManager(env: ServerEnvironment): RsaKeyManager {
  let privateKey: KeyObject | undefined;
  let publicKey: KeyObject | undefined;

  if (env.SYNC_PAY_RSA_PRIVATE_KEY_PEM) {
    privateKey = createPrivateKey(env.SYNC_PAY_RSA_PRIVATE_KEY_PEM);
  } else if (env.NODE_ENV === 'development' || env.NODE_ENV === 'test') {
    const pair = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    privateKey = createPrivateKey(pair.privateKey);
  } else {
    throw new Error('SYNC_PAY_RSA_PRIVATE_KEY_PEM is required in production');
  }

  if (env.SYNC_PAY_RSA_PUBLIC_KEY_PEM) {
    publicKey = createPublicKey(env.SYNC_PAY_RSA_PUBLIC_KEY_PEM);
  } else {
    publicKey = createPublicKey(privateKey);
  }

  return {
    keyId: env.SYNC_PAY_RSA_KEY_ID,
    privateKey,
    publicKey,
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
}

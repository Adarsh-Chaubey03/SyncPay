import { useEffect, useState } from 'react';
import type { OfflineQueuedPacket, ValidationIssue } from '@syncpay/shared';
import {
  validatePaymentInput,
  type OfflinePaymentConfig,
  type PaymentInput,
} from './crypto/payment-crypto.js';
import { OfflinePaymentQueue } from './offline/payment-queue.js';
import { OfflinePaymentCreationService } from './offline/payment-service.js';

type SyncConfigResponse = {
  keyId: string;
  publicKeyPem: string;
};

const queue = new OfflinePaymentQueue();
const paymentService = new OfflinePaymentCreationService(queue);

export default function App() {
  const [config, setConfig] = useState<OfflinePaymentConfig>({
    senderAccountId: '',
    deviceId: `device-${crypto.randomUUID()}`,
    signingKeyId: '',
    currency: 'INR',
  });
  const [recipientAccountId, setRecipientAccountId] = useState('');
  const [amountMinorText, setAmountMinorText] = useState('');
  const [issues, setIssues] = useState<ValidationIssue[]>([]);
  const [result, setResult] = useState<OfflineQueuedPacket | undefined>();
  const [packets, setPackets] = useState<OfflineQueuedPacket[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [registrationVerified, setRegistrationVerified] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [selectedPacketId, setSelectedPacketId] = useState('');
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => {
    void queue
      .loadConfig()
      .then(async (saved) => {
        if (saved) {
          setConfig(saved);
          setRegistrationVerified(await paymentService.hasCurrentDeviceRegistration(saved));
        }
      })
      .catch((caught: unknown) => {
        setError(caught instanceof Error ? caught.message : 'OFFLINE_CONFIG_UNAVAILABLE');
      });
    void refreshQueue();
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  async function refreshQueue(): Promise<void> {
    try {
      const status = await paymentService.getQueueStatus();
      setPackets(status.packets);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'OFFLINE_QUEUE_UNAVAILABLE');
    }
  }

  async function saveConfig(nextConfig: OfflinePaymentConfig): Promise<void> {
    const registration = nextConfig.registration;
    const identityChanged =
      config.deviceId !== nextConfig.deviceId ||
      config.ownerUserId !== nextConfig.ownerUserId ||
      config.signingKeyId !== nextConfig.signingKeyId;
    const persistedConfig = { ...nextConfig };
    if (identityChanged && registration) delete persistedConfig.registration;
    setConfig(persistedConfig);
    if (identityChanged) setRegistrationVerified(false);
    await queue.saveConfig(persistedConfig);
  }

  async function registerDevice(): Promise<void> {
    setRegistering(true);
    setError('');
    try {
      const baseUrl = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, '') ?? '';
      const registered = await paymentService.registerDevice(
        config,
        config.ownerUserId ?? '',
        baseUrl,
      );
      setConfig(registered);
      setRegistrationVerified(true);
      setError('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'DEVICE_REGISTRATION_FAILED');
    } finally {
      setRegistering(false);
    }
  }

  async function syncPublicRsaConfig(): Promise<void> {
    setError('');
    try {
      const baseUrl = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, '') ?? '';
      if (!baseUrl)
        throw new Error('VITE_API_BASE_URL is required to fetch public crypto configuration.');
      const response = await fetch(`${baseUrl}/api/crypto/rsa-public-key`);
      if (!response.ok) throw new Error('PUBLIC_CRYPTO_CONFIG_FETCH_FAILED');
      const remote = (await response.json()) as SyncConfigResponse;
      if (!remote.keyId || !remote.publicKeyPem) throw new Error('INVALID_PUBLIC_CRYPTO_CONFIG');
      await saveConfig({
        ...config,
        rsaKeyId: remote.keyId,
        rsaPublicKeyPem: remote.publicKeyPem,
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'PUBLIC_CRYPTO_CONFIG_FETCH_FAILED');
    }
  }

  function currentInput(): PaymentInput {
    return {
      recipientAccountId,
      amountMinorText,
      senderAccountId: config.senderAccountId,
      currency: config.currency,
      ttlSeconds: 15 * 60,
    };
  }

  function beginReview(): void {
    setError('');
    setResult(undefined);
    const validation = validatePaymentInput(currentInput());
    setIssues(validation);
    if (validation.length === 0) setReviewing(true);
  }

  async function createPayment(): Promise<void> {
    setBusy(true);
    setError('');
    try {
      const signingConfig = {
        ...config,
        signingKeyId: config.signingKeyId || `key-${config.deviceId}`,
      };
      await saveConfig(signingConfig);
      const created = await paymentService.create(currentInput(), signingConfig);
      setResult(created.packet);
      setReviewing(false);
      setRecipientAccountId('');
      setAmountMinorText('');
      await refreshQueue();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'LOCAL_PAYMENT_CREATION_FAILED');
    } finally {
      setBusy(false);
    }
  }

  async function deletePacket(packetId: string): Promise<void> {
    await queue.deletePacket(packetId);
    setSelectedPacketId('');
    await refreshQueue();
  }

  const selectedPacket = packets.find((packet) => packet.packetId === selectedPacketId);

  return (
    <main className="app-shell">
      <header className="app-header">
        <div>
          <p className="eyebrow">Offline-first payment instructions</p>
          <h1>SyncPay</h1>
        </div>
        <span className={`connectivity ${online ? 'online' : 'offline'}`}>
          {online ? 'Online' : 'Offline'}
        </span>
      </header>

      <section className="notice">
        SyncPay creates payment instructions. Saving locally does not transfer money or prove mesh
        delivery. Device registration is development-only and does not provide production
        authentication.
      </section>

      <div className="dashboard">
        <section className="card">
          <h2>Local setup</h2>
          <label>
            Sender account ID
            <input
              value={config.senderAccountId}
              onChange={(event) =>
                void saveConfig({ ...config, senderAccountId: event.target.value })
              }
              placeholder="account-sender"
            />
          </label>
          <label>
            Device ID
            <input
              value={config.deviceId}
              onChange={(event) => void saveConfig({ ...config, deviceId: event.target.value })}
            />
          </label>
          <label>
            Development owner user ID
            <input
              value={config.ownerUserId ?? ''}
              onChange={(event) => void saveConfig({ ...config, ownerUserId: event.target.value })}
              placeholder="user-demo"
            />
          </label>
          <label>
            Signing key ID
            <input
              value={config.signingKeyId}
              onChange={(event) => void saveConfig({ ...config, signingKeyId: event.target.value })}
              placeholder="key-device-1"
            />
          </label>
          <label>
            Currency
            <select
              value={config.currency}
              onChange={(event) =>
                void saveConfig({ ...config, currency: event.target.value as 'INR' })
              }
            >
              <option value="INR">INR</option>
            </select>
          </label>
          <button type="button" className="secondary" onClick={() => void syncPublicRsaConfig()}>
            Fetch and cache public RSA config
          </button>
          <button
            type="button"
            className="secondary"
            disabled={registering || !config.ownerUserId?.trim()}
            onClick={() => void registerDevice()}
          >
            {registering ? 'Registering device...' : 'Register device (development only)'}
          </button>
          <p className="config-status">
            Device registration:{' '}
            {registrationVerified
              ? `Registered as ${config.registration?.deviceId ?? config.deviceId}`
              : 'Not registered; this device is not transmission-ready'}
          </p>
          <p className="config-status">
            Public encryption key: {config.rsaPublicKeyPem ? 'Cached locally' : 'Not cached'}
          </p>
        </section>

        <section className="card">
          <h2>Create payment instruction</h2>
          {!reviewing ? (
            <>
              <label>
                Recipient Account ID
                <input
                  value={recipientAccountId}
                  onChange={(event) => setRecipientAccountId(event.target.value)}
                  placeholder="account-recipient"
                />
              </label>
              <label>
                Amount (minor units)
                <input
                  inputMode="numeric"
                  value={amountMinorText}
                  onChange={(event) => setAmountMinorText(event.target.value)}
                  placeholder="100"
                />
              </label>
              <p className="currency">Currency: {config.currency}</p>
              {issues.map((issue) => (
                <p className="field-error" key={`${issue.field}-${issue.message}`}>
                  {issue.message}
                </p>
              ))}
              {error && <p className="error">{error}</p>}
              <button type="button" onClick={beginReview}>
                Review payment
              </button>
            </>
          ) : (
            <div className="review">
              <h3>Review</h3>
              <dl>
                <dt>Recipient</dt>
                <dd>{recipientAccountId}</dd>
                <dt>Amount</dt>
                <dd>
                  {amountMinorText} {config.currency} minor units
                </dd>
              </dl>
              {error && <p className="error">{error}</p>}
              <div className="actions">
                <button type="button" className="secondary" onClick={() => setReviewing(false)}>
                  Edit
                </button>
                <button type="button" disabled={busy} onClick={() => void createPayment()}>
                  {busy ? 'Creating locally...' : 'Create and queue'}
                </button>
              </div>
            </div>
          )}

          {result && (
            <div className="success">
              <strong>Locally queued</strong>
              <p>Packet {result.packetId} is encrypted and stored in IndexedDB.</p>
              <p>This payment has not been transmitted or settled.</p>
            </div>
          )}
        </section>
      </div>

      <section className="card queue-card">
        <div className="queue-heading">
          <h2>Offline packet queue</h2>
          <button type="button" className="secondary" onClick={() => void refreshQueue()}>
            Refresh
          </button>
        </div>
        {packets.length === 0 ? (
          <p className="empty">No encrypted packets queued locally.</p>
        ) : (
          <div className="packet-layout">
            <ul className="packet-list">
              {packets.map((packet) => (
                <li key={packet.packetId}>
                  <button type="button" onClick={() => setSelectedPacketId(packet.packetId)}>
                    <span>{packet.packetId}</span>
                    <span className="packet-status">{packet.status}</span>
                  </button>
                </li>
              ))}
            </ul>
            {selectedPacket && (
              <div className="packet-details">
                <h3>Packet details</h3>
                <dl>
                  <dt>Packet ID</dt>
                  <dd>{selectedPacket.packetId}</dd>
                  <dt>Instruction ID</dt>
                  <dd>{selectedPacket.instructionId}</dd>
                  <dt>Status</dt>
                  <dd>{selectedPacket.status}</dd>
                  <dt>Lifecycle</dt>
                  <dd>Locally queued; mesh transmission not started</dd>
                  <dt>TTL</dt>
                  <dd>{selectedPacket.ttlRemaining}</dd>
                  <dt>Expires</dt>
                  <dd>{selectedPacket.expiresAt}</dd>
                  <dt>Envelope fingerprint</dt>
                  <dd className="fingerprint">{selectedPacket.envelopeFingerprint.value}</dd>
                </dl>
                <button
                  type="button"
                  className="danger"
                  onClick={() => void deletePacket(selectedPacket.packetId)}
                >
                  Delete queued packet
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </main>
  );
}

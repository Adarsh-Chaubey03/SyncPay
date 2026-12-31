import { useCallback, useEffect, useState } from 'react';
import type {
  BridgeCollectedPacket,
  BridgeUpload,
  GossipRoundResult,
  MeshSimulationState,
  OfflineQueuedPacket,
  SimulatedDeviceRole,
  ValidationIssue,
} from '@syncpay/shared';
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

async function meshRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const baseUrl = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, '') ?? '';
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...init?.headers },
  });
  if (!response.ok) {
    let message = `MESH_API_REQUEST_FAILED_${response.status}`;
    const body = await response.text();
    if (body) {
      try {
        const parsed: unknown = JSON.parse(body);
        if (
          parsed &&
          typeof parsed === 'object' &&
          'error' in parsed &&
          typeof parsed.error === 'string'
        ) {
          message = parsed.error;
        } else {
          message = body;
        }
      } catch {
        message = body;
      }
    }
    throw new Error(message);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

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
  const [meshState, setMeshState] = useState<MeshSimulationState>({ devices: [], packets: [] });
  const [meshError, setMeshError] = useState('');
  const [meshMessage, setMeshMessage] = useState('');
  const [meshBusy, setMeshBusy] = useState(false);
  const [simulatedDeviceId, setSimulatedDeviceId] = useState(
    `mesh-${crypto.randomUUID().slice(0, 8)}`,
  );
  const [simulatedRole, setSimulatedRole] = useState<SimulatedDeviceRole>('RELAY');
  const [selectedMeshDeviceId, setSelectedMeshDeviceId] = useState('');
  const [peerDeviceId, setPeerDeviceId] = useState('');
  const [meshPacketId, setMeshPacketId] = useState('');
  const [sourceDeviceId, setSourceDeviceId] = useState('');
  const [bridgeDeviceId, setBridgeDeviceId] = useState('');
  const [collectedPackets, setCollectedPackets] = useState<BridgeCollectedPacket[]>([]);
  const [lastGossipRound, setLastGossipRound] = useState<GossipRoundResult>();
  const [bridgeUpload, setBridgeUpload] = useState<BridgeUpload>();
  const [bridgeUploadBusy, setBridgeUploadBusy] = useState(false);
  const [phase7Error, setPhase7Error] = useState('');
  const [accounts, setAccounts] = useState<
    Array<{ accountId: string; currency: string; balanceMinor: number; status: string }>
  >([]);
  const [transactions, setTransactions] = useState<
    Array<{
      transactionId: string;
      status: 'PENDING' | 'SETTLED' | 'REJECTED';
      failureCode?: string;
      amountMinor: number;
      currency: string;
    }>
  >([]);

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

  const refreshMeshState = useCallback(async (): Promise<void> => {
    const state = await meshRequest<MeshSimulationState>('/api/mesh/state');
    setMeshState(state);
    setMeshError('');
  }, []);

  useEffect(() => {
    if (!online) return;
    let active = true;
    const refresh = async () => {
      try {
        const state = await meshRequest<MeshSimulationState>('/api/mesh/state');
        if (active) {
          setMeshState(state);
          setMeshError('');
        }
      } catch (caught) {
        if (active) {
          setMeshError(caught instanceof Error ? caught.message : 'MESH_STATE_UNAVAILABLE');
        }
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [online]);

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

  async function performMeshAction(
    action: () => Promise<void>,
    successMessage: string,
  ): Promise<void> {
    setMeshBusy(true);
    setMeshError('');
    setMeshMessage('');
    try {
      await action();
      await refreshMeshState();
      setMeshMessage(successMessage);
    } catch (caught) {
      setMeshError(caught instanceof Error ? caught.message : 'MESH_ACTION_FAILED');
    } finally {
      setMeshBusy(false);
    }
  }

  async function registerSimulatedDevice(): Promise<void> {
    await performMeshAction(async () => {
      const { device } = await meshRequest<{ device: MeshSimulationState['devices'][number] }>(
        '/api/mesh/devices',
        {
          method: 'POST',
          body: JSON.stringify({ deviceId: simulatedDeviceId, role: simulatedRole }),
        },
      );
      setSelectedMeshDeviceId(device.deviceId);
    }, 'Simulated device registered.');
  }

  async function updateSimulatedAvailability(): Promise<void> {
    const selected = meshState.devices.find((device) => device.deviceId === selectedMeshDeviceId);
    if (!selected) return;
    const nextAvailability = selected.availability === 'AVAILABLE' ? 'UNAVAILABLE' : 'AVAILABLE';
    await performMeshAction(async () => {
      await meshRequest(`/api/mesh/devices/${encodeURIComponent(selected.deviceId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ availability: nextAvailability }),
      });
    }, `Device marked ${nextAvailability.toLowerCase()}.`);
  }

  async function connectSimulatedPeers(method: 'PUT' | 'DELETE'): Promise<void> {
    await performMeshAction(
      async () => {
        await meshRequest(
          `/api/mesh/devices/${encodeURIComponent(selectedMeshDeviceId)}/peers/${encodeURIComponent(peerDeviceId)}`,
          { method },
        );
      },
      method === 'PUT' ? 'Peer connection established.' : 'Peer connection removed.',
    );
  }

  async function injectPersistedPacket(): Promise<void> {
    await performMeshAction(async () => {
      await meshRequest(`/api/mesh/packets/${encodeURIComponent(meshPacketId)}/inject`, {
        method: 'POST',
        body: JSON.stringify({ sourceDeviceId }),
      });
    }, 'Persisted packet injected into the software simulation.');
  }

  async function runMeshGossipRound(): Promise<void> {
    await performMeshAction(async () => {
      const result = await meshRequest<GossipRoundResult>('/api/mesh/gossip-rounds', {
        method: 'POST',
      });
      setLastGossipRound(result);
    }, 'Gossip round completed.');
  }

  async function collectBridgePackets(): Promise<void> {
    await performMeshAction(async () => {
      const result = await meshRequest<{ packets: BridgeCollectedPacket[] }>(
        `/api/mesh/bridges/${encodeURIComponent(bridgeDeviceId)}/collect`,
        { method: 'POST' },
      );
      setCollectedPackets(result.packets);
    }, 'Bridge collection completed; no upload or settlement was performed.');
  }

  async function uploadCollectedPackets(): Promise<void> {
    if (!bridgeDeviceId || collectedPackets.length === 0) return;
    setBridgeUploadBusy(true);
    setPhase7Error('');
    try {
      const response = await meshRequest<{ ok: true; data: BridgeUpload }>('/api/bridge/ingest', {
        method: 'POST',
        body: JSON.stringify({
          packets: collectedPackets.map((packet) => ({
            packetId: packet.packetId,
            instructionId: packet.instructionId,
            ciphertextHash: packet.ciphertextHash,
            encryptedEnvelope: packet.encryptedEnvelope,
            envelopeFingerprint: packet.envelopeFingerprint,
          })),
        }),
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer syncpay-dev-bridge-token',
          'x-syncpay-bridge-device-id': bridgeDeviceId,
        },
      });
      setBridgeUpload(response.data);
      await refreshPhase7Status(response.data.uploadId);
    } catch (caught) {
      setPhase7Error(caught instanceof Error ? caught.message : 'BRIDGE_UPLOAD_FAILED');
    } finally {
      setBridgeUploadBusy(false);
    }
  }

  async function refreshPhase7Status(uploadId?: string): Promise<void> {
    try {
      if (uploadId) {
        const uploadResponse = await meshRequest<{ ok: true; data: BridgeUpload }>(
          `/api/bridge/uploads/${encodeURIComponent(uploadId)}`,
          {
            headers: {
              authorization: 'Bearer syncpay-dev-bridge-token',
              'x-syncpay-bridge-device-id': bridgeDeviceId,
            },
          },
        );
        setBridgeUpload(uploadResponse.data);
      }
      const accountResponse = await meshRequest<{
        ok: true;
        data: {
          items: Array<{
            accountId: string;
            currency: string;
            balanceMinor: number;
            status: string;
          }>;
        };
      }>('/api/accounts', {
        headers: {
          authorization: 'Bearer syncpay-dev-bridge-token',
          'x-syncpay-bridge-device-id': bridgeDeviceId,
        },
      });
      setAccounts(accountResponse.data.items);
      const transactionResponse = await meshRequest<{
        ok: true;
        data: {
          items: Array<{
            transactionId: string;
            status: 'PENDING' | 'SETTLED' | 'REJECTED';
            failureCode?: string;
            amountMinor: number;
            currency: string;
          }>;
        };
      }>('/api/transactions', {
        headers: {
          authorization: 'Bearer syncpay-dev-bridge-token',
          'x-syncpay-bridge-device-id': bridgeDeviceId,
        },
      });
      setTransactions(transactionResponse.data.items);
    } catch (caught) {
      setPhase7Error(caught instanceof Error ? caught.message : 'PHASE7_STATUS_UNAVAILABLE');
    }
  }

  const selectedPacket = packets.find((packet) => packet.packetId === selectedPacketId);
  const selectedMeshDevice = meshState.devices.find(
    (device) => device.deviceId === selectedMeshDeviceId,
  );
  const peers = meshState.devices.filter((device) => device.deviceId !== selectedMeshDeviceId);
  const bridges = meshState.devices.filter((device) => device.role === 'BRIDGE');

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

      <section className="card mesh-card">
        <div className="queue-heading">
          <div>
            <h2>Software mesh simulation</h2>
            <p className="config-status">
              Simulated topology is process-local. Only packets already persisted by the server can
              be injected; this panel does not upload IndexedDB packets.
            </p>
          </div>
          <button
            type="button"
            className="secondary"
            disabled={meshBusy || !online}
            onClick={() =>
              void refreshMeshState().catch((caught: unknown) =>
                setMeshError(caught instanceof Error ? caught.message : 'MESH_STATE_UNAVAILABLE'),
              )
            }
          >
            Refresh mesh
          </button>
        </div>
        {!online && <p className="error">Mesh controls require a network connection.</p>}
        {meshError && <p className="error">{meshError}</p>}
        {meshMessage && <p className="success">{meshMessage}</p>}

        <div className="mesh-controls">
          <section>
            <h3>Register simulated device</h3>
            <label>
              Simulated device ID
              <input
                value={simulatedDeviceId}
                onChange={(event) => setSimulatedDeviceId(event.target.value)}
                maxLength={128}
              />
            </label>
            <label>
              Role
              <select
                value={simulatedRole}
                onChange={(event) => setSimulatedRole(event.target.value as SimulatedDeviceRole)}
              >
                <option value="SENDER">Sender</option>
                <option value="RELAY">Relay</option>
                <option value="BRIDGE">Bridge</option>
              </select>
            </label>
            <button
              type="button"
              disabled={meshBusy || !online || !simulatedDeviceId.trim()}
              onClick={() => void registerSimulatedDevice()}
            >
              Register simulated device
            </button>
          </section>

          <section>
            <h3>Manage peer links</h3>
            <label>
              Device
              <select
                value={selectedMeshDeviceId}
                onChange={(event) => setSelectedMeshDeviceId(event.target.value)}
              >
                <option value="">Select a device</option>
                {meshState.devices.map((device) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.deviceId}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Peer
              <select
                value={peerDeviceId}
                onChange={(event) => setPeerDeviceId(event.target.value)}
              >
                <option value="">Select a peer</option>
                {peers.map((device) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.deviceId}
                  </option>
                ))}
              </select>
            </label>
            <div className="actions">
              <button
                type="button"
                disabled={meshBusy || !online || !selectedMeshDeviceId || !peerDeviceId}
                onClick={() => void connectSimulatedPeers('PUT')}
              >
                Connect
              </button>
              <button
                type="button"
                className="secondary"
                disabled={meshBusy || !online || !selectedMeshDeviceId || !peerDeviceId}
                onClick={() => void connectSimulatedPeers('DELETE')}
              >
                Disconnect
              </button>
            </div>
            {selectedMeshDevice && (
              <button
                type="button"
                className="secondary"
                disabled={meshBusy || !online}
                onClick={() => void updateSimulatedAvailability()}
              >
                Mark {selectedMeshDevice.availability === 'AVAILABLE' ? 'unavailable' : 'available'}
              </button>
            )}
          </section>

          <section>
            <h3>Inject and propagate packet</h3>
            <label>
              Persisted server packet ID
              <input
                value={meshPacketId}
                onChange={(event) => setMeshPacketId(event.target.value)}
                placeholder="Existing MeshPacket ID"
              />
            </label>
            <label>
              Source device
              <select
                value={sourceDeviceId}
                onChange={(event) => setSourceDeviceId(event.target.value)}
              >
                <option value="">Select a source</option>
                {meshState.devices.map((device) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.deviceId}
                  </option>
                ))}
              </select>
            </label>
            <div className="actions">
              <button
                type="button"
                disabled={meshBusy || !online || !meshPacketId.trim() || !sourceDeviceId}
                onClick={() => void injectPersistedPacket()}
              >
                Inject packet
              </button>
              <button
                type="button"
                className="secondary"
                disabled={meshBusy || !online}
                onClick={() => void runMeshGossipRound()}
              >
                Run gossip round
              </button>
            </div>
            {lastGossipRound && (
              <div role="status">
                <p className="config-status">
                  Last round: {lastGossipRound.forwarded} forwarded, {lastGossipRound.expired}{' '}
                  expired, {lastGossipRound.outcomes.length} edge outcomes.
                </p>
                {lastGossipRound.outcomes.length > 0 && (
                  <ul className="mesh-list">
                    {lastGossipRound.outcomes.map((outcome, index) => (
                      <li
                        key={`${outcome.packetId}:${outcome.fromDeviceId}:${outcome.toDeviceId}:${index}`}
                      >
                        {outcome.packetId}: {outcome.fromDeviceId} → {outcome.toDeviceId} ·{' '}
                        {outcome.delivered ? 'delivered' : (outcome.reason ?? 'not delivered')}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>

          <section>
            <h3>Collect at bridge</h3>
            <label>
              Bridge device
              <select
                value={bridgeDeviceId}
                onChange={(event) => setBridgeDeviceId(event.target.value)}
              >
                <option value="">Select a bridge</option>
                {bridges.map((device) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.deviceId}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={meshBusy || !online || !bridgeDeviceId}
              onClick={() => void collectBridgePackets()}
            >
              Collect held packets
            </button>
            {collectedPackets.length > 0 && (
              <>
                <p className="config-status">
                  Collected packet references:{' '}
                  {collectedPackets.map((packet) => packet.packetId).join(', ')}
                </p>
                <button
                  type="button"
                  disabled={bridgeUploadBusy || !online}
                  onClick={() => void uploadCollectedPackets()}
                >
                  {bridgeUploadBusy ? 'Uploading...' : 'Upload collected packets'}
                </button>
              </>
            )}
            {phase7Error && <p className="error">{phase7Error}</p>}
            {bridgeUpload && (
              <div role="status" className="config-status">
                <p>
                  Upload <strong>{bridgeUpload.uploadId}</strong>: {bridgeUpload.status}
                </p>
                <ul className="mesh-list">
                  {bridgeUpload.packetResults.map((result) => (
                    <li key={result.packetId}>
                      {result.packetId}: {result.status}
                      {result.failureCode ? ` · ${result.failureCode}` : ''}
                      {result.transactionId ? ` · transaction ${result.transactionId}` : ''}
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => void refreshPhase7Status(bridgeUpload.uploadId)}
                >
                  Refresh processing and ledger
                </button>
              </div>
            )}
          </section>
        </div>

        <h3>Current topology and packet state</h3>
        {meshState.devices.length === 0 && meshState.packets.length === 0 ? (
          <p className="empty">No simulated devices or packets. Register devices to begin.</p>
        ) : (
          <div className="mesh-state">
            <div>
              <h4>Devices</h4>
              <ul className="mesh-list">
                {meshState.devices.map((device) => (
                  <li key={device.deviceId}>
                    <strong>{device.deviceId}</strong> · {device.role} · {device.availability}
                    <br />
                    Peers: {device.connectedPeerIds.join(', ') || 'none'}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4>Packets</h4>
              <ul className="mesh-list">
                {meshState.packets.map((packet) => (
                  <li key={packet.packetId}>
                    <strong>{packet.packetId}</strong> · {packet.status}
                    <br />
                    Hops: {packet.hopCount} · TTL: {packet.ttlRemaining} · Held by:{' '}
                    {packet.holderDeviceIds.join(', ') || 'none'}
                    <br />
                    Collected by bridges: {packet.collectedByBridgeIds.join(', ') || 'none'}
                    {packet.forwardingHistory.length > 0 && (
                      <ol>
                        {packet.forwardingHistory.map((event) => (
                          <li key={event.eventId}>
                            {event.fromDeviceId} → {event.toDeviceId} (TTL {event.ttlRemaining})
                          </li>
                        ))}
                      </ol>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
        <h3>Simulated ledger and balances</h3>
        {accounts.length === 0 ? (
          <p className="empty">No account balances loaded.</p>
        ) : (
          <ul className="mesh-list">
            {accounts.map((account) => (
              <li key={account.accountId}>
                <strong>{account.accountId}</strong> · {account.status} · {account.currency}{' '}
                {account.balanceMinor} minor units
              </li>
            ))}
          </ul>
        )}
        {transactions.length > 0 && (
          <>
            <h4>Latest simulated transactions</h4>
            <ul className="mesh-list">
              {transactions.map((transaction) => (
                <li key={transaction.transactionId}>
                  <strong>{transaction.transactionId}</strong> · {transaction.status} ·{' '}
                  {transaction.amountMinor} {transaction.currency}
                  {transaction.failureCode ? ` · ${transaction.failureCode}` : ''}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </main>
  );
}

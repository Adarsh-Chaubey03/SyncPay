import { useCallback, useEffect, useState } from 'react';
import type {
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

type DemoAccount = {
  accountId: string;
  vpa: string;
  ownerUserId: string;
  displayName: string;
  currency: string;
  balanceMinor: number;
  status: string;
};

const bridgeHeaders = {
  authorization: `Bearer ${import.meta.env.VITE_SYNC_PAY_DEV_BRIDGE_TOKEN ?? 'syncpay-dev-bridge-token'}`,
  'x-syncpay-bridge-device-id': 'phone-bridge',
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
    senderAccountId: 'account-alice',
    deviceId: 'phone-alice',
    signingKeyId: '',
    ownerUserId: 'user-demo-alice',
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
  const [lastGossipRound, setLastGossipRound] = useState<GossipRoundResult>();
  const [bridgeUploads, setBridgeUploads] = useState<BridgeUpload[]>([]);
  const [sendingPacketId, setSendingPacketId] = useState('');
  const [phase7Error, setPhase7Error] = useState('');
  const [accounts, setAccounts] = useState<DemoAccount[]>([]);
  const [transactions, setTransactions] = useState<
    Array<{
      transactionId: string;
      senderAccountId: string;
      recipientAccountId: string;
      status: 'PENDING' | 'SETTLED' | 'REJECTED';
      failureCode?: string;
      amountMinor: number;
      currency: string;
      createdAt: string;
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
    if (navigator.onLine) void refreshPhase7Status();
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

  async function selectSenderAccount(accountId: string): Promise<void> {
    const account = accounts.find((candidate) => candidate.accountId === accountId);
    if (!account) return;
    const senderName = account.vpa.split('@')[0];
    await saveConfig({
      ...config,
      senderAccountId: account.accountId,
      ownerUserId: account.ownerUserId,
      deviceId: `phone-${senderName}`,
      signingKeyId: `key-phone-${senderName}`,
    });
  }

  async function registerDevice(): Promise<void> {
    setRegistering(true);
    setError('');
    try {
      const baseUrl = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, '') ?? '';
      const response = await fetch(`${baseUrl}/api/crypto/rsa-public-key`);
      if (!response.ok) throw new Error('PUBLIC_CRYPTO_CONFIG_FETCH_FAILED');
      const remote = (await response.json()) as SyncConfigResponse;
      if (!remote.keyId || !remote.publicKeyPem) throw new Error('INVALID_PUBLIC_CRYPTO_CONFIG');
      const readyConfig = {
        ...config,
        rsaKeyId: remote.keyId,
        rsaPublicKeyPem: remote.publicKeyPem,
        signingKeyId: config.signingKeyId || `key-${config.deviceId}`,
      };
      await saveConfig(readyConfig);
      const registered = await paymentService.registerDevice(
        readyConfig,
        readyConfig.ownerUserId ?? '',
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

  async function sendPacketToMesh(packet: OfflineQueuedPacket): Promise<void> {
    setSendingPacketId(packet.packetId);
    setMeshError('');
    setMeshMessage('');
    try {
      const sourceDeviceId = packet.signingDeviceId ?? config.deviceId;
      const sent = await meshRequest<{ packetId: string; status: string }>('/api/demo/send', {
        method: 'POST',
        body: JSON.stringify({
          sourceDeviceId,
          ttlRemaining: packet.ttlRemaining,
          encryptedEnvelope: packet.encryptedEnvelope,
          envelopeFingerprint: packet.envelopeFingerprint,
          ciphertextHash: packet.ciphertextHash,
        }),
      });
      await refreshMeshState();
      setMeshMessage(`Encrypted packet ${sent.packetId} injected at ${sourceDeviceId}.`);
    } catch (caught) {
      setMeshError(caught instanceof Error ? caught.message : 'DEMO_PAYMENT_SEND_FAILED');
    } finally {
      setSendingPacketId('');
    }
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

  async function flushBridgePackets(): Promise<void> {
    setMeshBusy(true);
    setPhase7Error('');
    try {
      const response = await meshRequest<{ uploads: BridgeUpload[] }>('/api/mesh/flush', {
        method: 'POST',
      });
      setBridgeUploads(response.uploads);
      await Promise.all([refreshMeshState(), refreshPhase7Status()]);
    } catch (caught) {
      setPhase7Error(caught instanceof Error ? caught.message : 'BRIDGE_FLUSH_FAILED');
    } finally {
      setMeshBusy(false);
    }
  }

  async function resetMeshSimulation(): Promise<void> {
    await performMeshAction(async () => {
      await meshRequest('/api/mesh/reset', { method: 'POST' });
      setBridgeUploads([]);
      setLastGossipRound(undefined);
    }, 'Mesh simulation reset; account balances and transaction history were preserved.');
    await refreshPhase7Status();
  }

  async function refreshPhase7Status(): Promise<void> {
    try {
      const accountResponse = await meshRequest<{
        ok: true;
        data: {
          items: DemoAccount[];
        };
      }>('/api/accounts', {
        headers: bridgeHeaders,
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
            senderAccountId: string;
            recipientAccountId: string;
            createdAt: string;
          }>;
        };
      }>('/api/transactions', {
        headers: bridgeHeaders,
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
  const senderAccounts = accounts.filter((account) => account.accountId !== recipientAccountId);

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
        This local simulation signs and encrypts payment instructions on your device, routes them
        through simulated peers, and settles eligible transfers in MongoDB. It does not connect to
        UPI/NPCI or move real money.
      </section>

      <div className="dashboard">
        <section className="card">
          <h2>Demo sender device</h2>
          <label>
            Sender account
            <select
              value={config.senderAccountId}
              onChange={(event) => void selectSenderAccount(event.target.value)}
            >
              {accounts.map((account) => (
                <option key={account.accountId} value={account.accountId}>
                  {account.displayName} · {account.vpa}
                </option>
              ))}
            </select>
          </label>
          <p className="config-status">
            Signing device: {config.deviceId} · account owner: {config.ownerUserId}
          </p>
          <p className="config-status">
            Signing keys stay in this browser's IndexedDB; only the Ed25519 public key is
            registered.
          </p>
          <button
            type="button"
            className="secondary"
            disabled={registering || !online || !config.ownerUserId}
            onClick={() => void registerDevice()}
          >
            {registering ? 'Preparing device...' : 'Prepare sender device'}
          </button>
          <p className="config-status">
            Device registration:{' '}
            {registrationVerified
              ? `Ready as ${config.registration?.deviceId ?? config.deviceId}`
              : 'Not prepared'}
          </p>
          <p className="config-status">
            Public encryption key: {config.rsaPublicKeyPem ? 'Cached locally' : 'Not cached'}
          </p>
          {error && <p className="error">{error}</p>}
        </section>

        <section className="card">
          <h2>Create payment instruction</h2>
          {!reviewing ? (
            <>
              <label>
                Recipient account
                <select
                  value={recipientAccountId}
                  onChange={(event) => setRecipientAccountId(event.target.value)}
                >
                  <option value="">Select a recipient</option>
                  {senderAccounts.map((account) => (
                    <option key={account.accountId} value={account.accountId}>
                      {account.displayName} · {account.vpa}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Amount (minor units; 100 paise = ₹1)
                <input
                  inputMode="numeric"
                  value={amountMinorText}
                  onChange={(event) => setAmountMinorText(event.target.value)}
                  placeholder="10000"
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
                <dd>
                  {accounts.find((account) => account.accountId === recipientAccountId)?.vpa ??
                    recipientAccountId}
                </dd>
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
                  {busy ? 'Signing and encrypting...' : 'Create offline packet'}
                </button>
              </div>
            </div>
          )}

          {result && (
            <div className="success">
              <strong>Created locally</strong>
              <p>Packet {result.packetId} is signed, encrypted, and stored in IndexedDB.</p>
              <p>
                Send it to the simulated mesh when connected; settlement occurs only after bridge
                ingestion.
              </p>
              <button
                type="button"
                disabled={!online || !registrationVerified || sendingPacketId === result.packetId}
                onClick={() => void sendPacketToMesh(result)}
              >
                {sendingPacketId === result.packetId
                  ? 'Sending to mesh...'
                  : 'Send encrypted packet to mesh'}
              </button>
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
                  <dd>
                    {meshState.packets.some((packet) => packet.packetId === selectedPacket.packetId)
                      ? 'Transmitted to the simulated mesh'
                      : 'Locally queued; mesh transmission not started'}
                  </dd>
                  <dt>TTL</dt>
                  <dd>{selectedPacket.ttlRemaining}</dd>
                  <dt>Expires</dt>
                  <dd>{selectedPacket.expiresAt}</dd>
                  <dt>Envelope fingerprint</dt>
                  <dd className="fingerprint">{selectedPacket.envelopeFingerprint.value}</dd>
                </dl>
                <button
                  type="button"
                  disabled={
                    !online ||
                    !registrationVerified ||
                    sendingPacketId === selectedPacket.packetId ||
                    meshState.packets.some((packet) => packet.packetId === selectedPacket.packetId)
                  }
                  onClick={() => void sendPacketToMesh(selectedPacket)}
                >
                  {sendingPacketId === selectedPacket.packetId
                    ? 'Sending to mesh...'
                    : 'Send encrypted packet to mesh'}
                </button>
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
          <button
            type="button"
            className="danger"
            disabled={meshBusy || !online}
            onClick={() => void resetMeshSimulation()}
          >
            Reset simulation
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
            <h3>Bridge upload and settlement</h3>
            <p className="config-status">
              Flush collects packets held by available bridge devices, authenticates the simulated
              bridge identity, verifies each signed instruction, and settles eligible payments in a
              MongoDB transaction.
            </p>
            <button
              type="button"
              disabled={meshBusy || !online}
              onClick={() => void flushBridgePackets()}
            >
              {meshBusy ? 'Flushing bridges...' : 'Flush bridges'}
            </button>
            {phase7Error && <p className="error">{phase7Error}</p>}
            {bridgeUploads.length > 0 && (
              <div role="status" className="config-status">
                {bridgeUploads.map((upload) => (
                  <div key={upload.uploadId}>
                    <p>
                      Bridge upload <strong>{upload.uploadId}</strong>: {upload.status}
                    </p>
                    <ul className="mesh-list">
                      {upload.packetResults.map((packetResult) => (
                        <li key={packetResult.packetId}>
                          {packetResult.packetId}: {packetResult.status}
                          {packetResult.failureCode ? ` · ${packetResult.failureCode}` : ''}
                          {packetResult.transactionId
                            ? ` · transaction ${packetResult.transactionId}`
                            : ''}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
                <button
                  type="button"
                  className="secondary"
                  onClick={() => void refreshPhase7Status()}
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
                <strong>{account.displayName}</strong> · {account.vpa} · {account.status} ·{' '}
                {account.currency} {(account.balanceMinor / 100).toFixed(2)}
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
                  {accounts.find((account) => account.accountId === transaction.senderAccountId)
                    ?.vpa ?? transaction.senderAccountId}{' '}
                  →{' '}
                  {accounts.find((account) => account.accountId === transaction.recipientAccountId)
                    ?.vpa ?? transaction.recipientAccountId}{' '}
                  · {(transaction.amountMinor / 100).toFixed(2)} {transaction.currency}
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

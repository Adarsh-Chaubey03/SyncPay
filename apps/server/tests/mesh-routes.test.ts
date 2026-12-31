import { generateKeyPairSync } from 'node:crypto';
import request from 'supertest';
import type { BridgeCollectedPacket, MeshSimulationPacket } from '@syncpay/shared';
import { createApp } from '../src/app.js';
import { MeshSimulationService } from '../src/services/mesh-simulation-service.js';
import { SimulatedDeviceRegistry } from '../src/services/simulated-device-registry.js';

const packet: MeshSimulationPacket = {
  packetId: 'packet-1',
  instructionId: 'instruction-1',
  ciphertextHash: 'a'.repeat(64),
  status: 'INJECTED',
  hopCount: 0,
  ttlRemaining: 3,
  sourceDeviceId: 'sender-1',
  holderDeviceIds: ['sender-1'],
  forwardingHistory: [],
  collectedByBridgeIds: [],
  expiresAt: '2026-12-31T00:15:00.000Z',
  updatedAt: '2026-12-31T00:00:00.000Z',
};

function createTestApp() {
  const devices = new SimulatedDeviceRegistry();
  const collected: BridgeCollectedPacket[] = [];
  const service = {
    devices,
    injectPacket: jest.fn().mockResolvedValue(packet),
    runGossipRound: jest.fn().mockResolvedValue({ forwarded: 1, expired: 0, outcomes: [] }),
    getState: jest.fn().mockResolvedValue({ devices: [], packets: [packet] }),
    collectBridgePackets: jest.fn().mockImplementation(async (deviceId: string) => {
      const device = devices.get(deviceId);
      if (!device) throw new Error('SIMULATED_DEVICE_NOT_FOUND');
      if (!device.bridgeEnabled) throw new Error('SIMULATED_DEVICE_NOT_BRIDGE');
      return collected;
    }),
  };
  return {
    app: createApp({ NODE_ENV: 'test' }, service as unknown as MeshSimulationService),
    devices,
    service,
  };
}

describe('mesh simulation routes', () => {
  it('does not mount unauthenticated mesh controls in production', async () => {
    const keys = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const app = createApp({
      NODE_ENV: 'production',
      SYNC_PAY_RSA_PRIVATE_KEY_PEM: keys.privateKey,
      SYNC_PAY_RSA_PUBLIC_KEY_PEM: keys.publicKey,
    });

    await request(app).get('/api/mesh/devices').expect(404);
    await request(app)
      .post('/api/mesh/devices')
      .send({ deviceId: 'attacker-device', role: 'BRIDGE' })
      .expect(404);
  });


  it('protects account and transaction visibility with bridge authentication', async () => {
    const { app } = createTestApp();
    await request(app).get('/api/accounts').expect(401);
    await request(app).get('/api/accounts/account-sender').expect(401);
    await request(app).get('/api/transactions').expect(401);
  });

  it('registers devices, updates availability, connects peers, and lists simulation state', async () => {
    const { app } = createTestApp();
    const sender = await request(app)
      .post('/api/mesh/devices')
      .send({ deviceId: 'sender-1', role: 'SENDER' })
      .expect(201);
    const relay = await request(app)
      .post('/api/mesh/devices')
      .send({ deviceId: 'relay-1', role: 'RELAY' })
      .expect(201);

    expect(sender.body.device.bridgeEnabled).toBe(false);
    expect(relay.body.device.role).toBe('RELAY');
    await request(app).put('/api/mesh/devices/sender-1/peers/relay-1').expect(200);
    const list = await request(app).get('/api/mesh/devices').expect(200);
    expect(list.body.devices).toHaveLength(2);
    await request(app)
      .patch('/api/mesh/devices/relay-1')
      .send({ availability: 'UNAVAILABLE' })
      .expect(200);
    await request(app).delete('/api/mesh/devices/sender-1/peers/relay-1').expect(204);
  });

  it('returns clear validation, duplicate, unavailable peer, and missing device errors', async () => {
    const { app } = createTestApp();
    await request(app).post('/api/mesh/devices').send({ deviceId: '', role: 'RELAY' }).expect(400);
    await request(app)
      .post('/api/mesh/devices')
      .send({ deviceId: 'sender-1', role: 'SENDER' })
      .expect(201);
    await request(app)
      .post('/api/mesh/devices')
      .send({ deviceId: 'relay-1', role: 'RELAY' })
      .expect(201);
    await request(app)
      .post('/api/mesh/devices')
      .send({ deviceId: 'sender-1', role: 'SENDER' })
      .expect(409);
    await request(app).put('/api/mesh/devices/sender-1/peers/missing').expect(404);
    await request(app)
      .patch('/api/mesh/devices/relay-1')
      .send({ availability: 'UNAVAILABLE' })
      .expect(200);
    await request(app).put('/api/mesh/devices/sender-1/peers/relay-1').expect(409);
    await request(app)
      .patch('/api/mesh/devices/missing')
      .send({ availability: 'UNAVAILABLE' })
      .expect(404);
  });

  it('injects persisted packets, runs gossip, and exposes state without encrypted envelopes', async () => {
    const { app, service } = createTestApp();
    const injection = await request(app)
      .post('/api/mesh/packets/packet-1/inject')
      .send({ sourceDeviceId: 'sender-1' })
      .expect(202);
    expect(injection.body.packet).toEqual(packet);
    expect(service.injectPacket).toHaveBeenCalledWith('packet-1', 'sender-1');
    const gossip = await request(app).post('/api/mesh/gossip-rounds').expect(200);
    expect(gossip.body.forwarded).toBe(1);
    const state = await request(app).get('/api/mesh/state').expect(200);
    expect(state.body.packets[0]).not.toHaveProperty('encryptedEnvelope');
    await request(app)
      .post('/api/mesh/packets/packet-1/inject')
      .send({ sourceDeviceId: '' })
      .expect(400);
  });

  it('collects bridge packet references without claiming backend acknowledgement', async () => {
    const { app, service, devices } = createTestApp();
    const response = await request(app).post('/api/mesh/bridges/bridge-1/collect').expect(404);
    expect(response.body.error).toBe('SIMULATED_DEVICE_NOT_FOUND');
    devices.register({ deviceId: 'bridge-1', role: 'BRIDGE' });

    const collection = await request(app).post('/api/mesh/bridges/bridge-1/collect').expect(200);
    expect(collection.body.packets).toEqual([]);
    expect(service.collectBridgePackets).toHaveBeenCalledWith('bridge-1');
  });
});

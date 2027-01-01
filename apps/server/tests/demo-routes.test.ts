import express from 'express';
import request from 'supertest';
import type { EncryptedEnvelope, SignedPaymentInstruction } from '@syncpay/shared';
import { PaymentInstructionProcessor } from '../src/crypto/payment-instruction-processor.js';
import { DeviceModel } from '../src/models/device.model.js';
import { createDemoRouter } from '../src/routes/demo.js';
import type { BridgeIngestionService } from '../src/services/bridge-ingestion-service.js';
import type { MeshSimulationService } from '../src/services/mesh-simulation-service.js';
import { SimulatedDeviceRegistry } from '../src/services/simulated-device-registry.js';

const envelope: EncryptedEnvelope = {
  envelopeVersion: 1,
  asymAlgorithm: 'RSA-OAEP-256',
  symAlgorithm: 'AES-256-GCM',
  rsaKeyId: 'rsa-1',
  encryptedAesKeyBase64: 'AQID',
  ivBase64: 'BAUGBwgJCgsMDQ4P',
  ciphertextBase64: 'AAECAw==',
  authTagBase64: 'EBESExQVFhcYGRobHB0eHw==',
  canonicalizationVersion: 1,
};

const signedInstruction: SignedPaymentInstruction = {
  instructionId: 'instruction-1',
  senderAccountId: 'account-alice',
  recipientAccountId: 'account-bob',
  amountMinor: 100,
  currency: 'INR',
  nonce: '0123456789abcdef',
  expiresAt: '2027-01-01T00:15:00.000Z',
  canonicalizationVersion: 1,
  signingDeviceId: 'phone-alice',
  signingKeyId: 'key-phone-alice',
  signedAt: '2027-01-01T00:00:00.000Z',
  signatureBase64: 'c2lnbmF0dXJl',
};

function createTestRouter() {
  const devices = new SimulatedDeviceRegistry();
  devices.register({ deviceId: 'phone-alice', role: 'SENDER' });
  devices.register({ deviceId: 'phone-relay', role: 'RELAY' });
  devices.register({ deviceId: 'phone-bridge', role: 'BRIDGE' });
  const meshService = {
    devices,
    injectPacket: jest.fn().mockResolvedValue({
      packetId: 'packet-instruction-1',
      instructionId: 'instruction-1',
      status: 'INJECTED',
      sourceDeviceId: 'phone-alice',
      ttlRemaining: 3,
    }),
    collectBridgePackets: jest.fn().mockResolvedValue([
      {
        packetId: 'packet-instruction-1',
        instructionId: 'instruction-1',
        ciphertextHash: 'a'.repeat(64),
        encryptedEnvelope: envelope,
        envelopeFingerprint: { algorithm: 'SHA-256', value: 'b'.repeat(64) },
        hopCount: 1,
        ttlRemaining: 2,
        expiresAt: '2027-01-01T00:15:00.000Z',
      },
    ]),
    reset: jest.fn().mockResolvedValue({ packetsReset: 1 }),
  } as unknown as MeshSimulationService;
  const bridgeService = {
    submit: jest.fn().mockResolvedValue({
      duplicateUpload: false,
      upload: {
        uploadId: 'upload-1',
        bridgeDeviceId: 'phone-bridge',
        packetIds: ['packet-instruction-1'],
        status: 'COMPLETED',
        receivedAt: '2027-01-01T00:00:00.000Z',
        packetResults: [],
      },
    }),
  } as unknown as BridgeIngestionService;
  const app = express();
  app.use(express.json());
  app.use(
    createDemoRouter({
      rsaKeys: {} as never,
      meshService,
      bridgeService,
    }),
  );
  return { app, devices, meshService, bridgeService };
}

describe('demo workflow routes', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('validates and injects a signed encrypted packet without accepting plaintext payment data', async () => {
    const { app, meshService } = createTestRouter();
    const process = jest.spyOn(PaymentInstructionProcessor.prototype, 'process').mockResolvedValue({
      instruction: signedInstruction,
      envelopeFingerprint: { algorithm: 'SHA-256', value: 'b'.repeat(64) },
    });

    const response = await request(app)
      .post('/api/demo/send')
      .send({
        sourceDeviceId: 'phone-alice',
        ttlRemaining: 4,
        encryptedEnvelope: envelope,
        envelopeFingerprint: { algorithm: 'SHA-256', value: 'b'.repeat(64) },
        ciphertextHash: 'a'.repeat(64),
      })
      .expect(202);

    expect(process).toHaveBeenCalledWith(
      envelope,
      { algorithm: 'SHA-256', value: 'b'.repeat(64) },
      'a'.repeat(64),
      4,
      'phone-alice',
    );
    expect(meshService.injectPacket).toHaveBeenCalledWith('packet-instruction-1', 'phone-alice');
    expect(response.body).toMatchObject({
      packetId: 'packet-instruction-1',
      instructionId: 'instruction-1',
      status: 'INJECTED',
    });
    expect(response.body).not.toHaveProperty('ciphertext');
  });

  it('rejects a relay as the packet sender before validating the envelope', async () => {
    const { app, devices, meshService } = createTestRouter();
    const payload = {
      sourceDeviceId: 'phone-relay',
      encryptedEnvelope: envelope,
      envelopeFingerprint: { algorithm: 'SHA-256', value: 'b'.repeat(64) },
      ciphertextHash: 'a'.repeat(64),
    };

    await request(app).post('/api/demo/send').send(payload).expect(422);
    expect(meshService.injectPacket).not.toHaveBeenCalled();
    expect(devices.get('phone-relay')?.role).toBe('RELAY');
  });

  it('rejects a signed instruction submitted by a different simulated sender', async () => {
    const { app, meshService } = createTestRouter();
    const process = jest.spyOn(PaymentInstructionProcessor.prototype, 'process').mockResolvedValue({
      instruction: { ...signedInstruction, signingDeviceId: 'phone-other' },
      envelopeFingerprint: { algorithm: 'SHA-256', value: 'b'.repeat(64) },
    });

    await request(app)
      .post('/api/demo/send')
      .send({
        sourceDeviceId: 'phone-alice',
        encryptedEnvelope: envelope,
        envelopeFingerprint: { algorithm: 'SHA-256', value: 'b'.repeat(64) },
        ciphertextHash: 'a'.repeat(64),
      })
      .expect(403);
    expect(process).toHaveBeenCalledTimes(1);
    expect(meshService.injectPacket).not.toHaveBeenCalled();
  });

  it('flushes held packets through the ingestion service and resets simulation state', async () => {
    const { app, meshService, bridgeService } = createTestRouter();
    jest.spyOn(DeviceModel, 'findOne').mockReturnValue({
      exec: async () => ({ _id: { toString: () => 'bridge-object-id' } }),
    } as never);

    const flush = await request(app).post('/api/mesh/flush').expect(200);
    expect(meshService.collectBridgePackets).toHaveBeenCalledWith('phone-bridge');
    expect(bridgeService.submit).toHaveBeenCalledWith(
      'phone-bridge',
      'bridge-object-id',
      expect.stringMatching(/^upload-[a-f0-9]{64}$/),
      [
        expect.objectContaining({
          packetId: 'packet-instruction-1',
          instructionId: 'instruction-1',
          ciphertextHash: 'a'.repeat(64),
        }),
      ],
    );
    expect(flush.body.uploads[0].status).toBe('COMPLETED');

    await request(app).post('/api/mesh/reset').expect(200);
    expect(meshService.reset).toHaveBeenCalledTimes(1);
  });

  it('rejects plaintext sender payloads rather than bypassing signing and encryption', async () => {
    const { app } = createTestRouter();
    await request(app)
      .post('/api/demo/send')
      .send({ senderVpa: 'alice@demo', receiverVpa: 'bob@demo', amount: 100, pin: '1234' })
      .expect(400);
  });
});

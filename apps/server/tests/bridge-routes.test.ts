import request from 'supertest';
import express from 'express';
import { createBridgeRouter } from '../src/routes/bridge.js';
import { DeviceModel } from '../src/models/device.model.js';
import type { BridgeIngestionService } from '../src/services/bridge-ingestion-service.js';

function createTestRouter() {
  const service = {
    submit: jest.fn().mockResolvedValue({
      duplicateUpload: false,
      upload: {
        uploadId: 'upload-1',
        bridgeDeviceId: 'bridge-1',
        packetIds: ['packet-1'],
        status: 'COMPLETED',
        receivedAt: '2026-12-31T10:00:00.000Z',
        packetResults: [
          {
            packetId: 'packet-1',
            instructionId: 'instruction-1',
            status: 'ACCEPTED',
            transactionId: 'txn-1',
          },
        ],
      },
    }),
    getUpload: jest.fn().mockResolvedValue({
      uploadId: 'upload-1',
      bridgeDeviceId: 'bridge-1',
      packetIds: ['packet-1'],
      status: 'COMPLETED',
      receivedAt: '2026-12-31T10:00:00.000Z',
      packetResults: [
        {
          packetId: 'packet-1',
          instructionId: 'instruction-1',
          status: 'ACCEPTED',
          transactionId: 'txn-1',
        },
      ],
    }),
  } as unknown as BridgeIngestionService;

  const app = express();
  app.use(express.json());
  app.use(
    createBridgeRouter(
      {
        NODE_ENV: 'test',
        PORT: 4000,
        MONGODB_URI: 'mongodb://localhost:27017/syncpay',
        REDIS_URL: 'redis://localhost:6379',
        LOG_LEVEL: 'error',
        SYNC_PAY_RSA_KEY_ID: 'syncpay-rsa-dev-1',
        SYNC_PAY_DEV_BRIDGE_TOKEN: 'syncpay-dev-bridge-token',
      },
      service,
    ),
  );
  return { app, service };
}

describe('bridge ingestion routes', () => {
  beforeEach(() => {
    jest.spyOn(DeviceModel, 'findOne').mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        _id: { toString: () => '507f1f77bcf86cd799439011' },
        deviceId: 'bridge-1',
        bridgeEnabled: true,
        status: 'ACTIVE',
      }),
    } as never);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('authenticates a bridge and acknowledges a durably created upload', async () => {
    const { app, service } = createTestRouter();
    const response = await request(app)
      .post('/api/bridge/uploads')
      .set('Authorization', 'Bearer syncpay-dev-bridge-token')
      .set('X-SyncPay-Bridge-Device-Id', 'bridge-1')
      .send({
        uploadId: 'upload-1',
        packets: [
          {
            packetId: 'packet-1',
            instructionId: 'instruction-1',
            ciphertextHash: 'a'.repeat(64),
            encryptedEnvelope: {
              envelopeVersion: 1,
              asymAlgorithm: 'RSA-OAEP-256',
              symAlgorithm: 'AES-256-GCM',
              rsaKeyId: 'syncpay-rsa-dev-1',
              encryptedAesKeyBase64: 'a',
              ivBase64: 'a'.repeat(16),
              ciphertextBase64: 'a',
              authTagBase64: 'a'.repeat(16),
              canonicalizationVersion: 1,
            },
            envelopeFingerprint: { algorithm: 'SHA-256', value: 'b'.repeat(64) },
          },
        ],
      })
      .expect(202);

    expect(response.body.ok).toBe(true);
    expect(response.body.data.status).toBe('COMPLETED');
    expect(service.submit).toHaveBeenCalledWith(
      'bridge-1',
      '507f1f77bcf86cd799439011',
      'upload-1',
      expect.any(Array),
    );
  });

  it('registers the primary ingestion endpoint before any compatibility request', async () => {
    const { app, service } = createTestRouter();
    const response = await request(app)
      .post('/api/bridge/ingest')
      .set('Authorization', 'Bearer syncpay-dev-bridge-token')
      .set('X-SyncPay-Bridge-Device-Id', 'bridge-1')
      .send({
        uploadId: 'upload-primary',
        packets: [
          {
            packetId: 'packet-1',
            instructionId: 'instruction-1',
            ciphertextHash: 'a'.repeat(64),
            encryptedEnvelope: {
              envelopeVersion: 1,
              asymAlgorithm: 'RSA-OAEP-256',
              symAlgorithm: 'AES-256-GCM',
              rsaKeyId: 'syncpay-rsa-dev-1',
              encryptedAesKeyBase64: 'a',
              ivBase64: 'a'.repeat(16),
              ciphertextBase64: 'a',
              authTagBase64: 'a'.repeat(16),
              canonicalizationVersion: 1,
            },
            envelopeFingerprint: { algorithm: 'SHA-256', value: 'b'.repeat(64) },
          },
        ],
      })
      .expect(202);

    expect(response.body.data.uploadId).toBe('upload-primary');
    expect(service.submit).toHaveBeenCalledWith(
      'bridge-1',
      '507f1f77bcf86cd799439011',
      'upload-primary',
      expect.any(Array),
    );
  });

  it('requires bridge authentication and validates malformed uploads', async () => {
    const { app } = createTestRouter();
    await request(app).post('/api/bridge/uploads').send({ packets: [] }).expect(401);
    await request(app)
      .post('/api/bridge/uploads')
      .set('Authorization', 'Bearer syncpay-dev-bridge-token')
      .set('X-SyncPay-Bridge-Device-Id', 'bridge-1')
      .send({ packets: [] })
      .expect(400);
  });

  it('returns upload processing status only to the authenticated bridge', async () => {
    const { app } = createTestRouter();
    const response = await request(app)
      .get('/api/bridge/uploads/upload-1')
      .set('Authorization', 'Bearer syncpay-dev-bridge-token')
      .set('X-SyncPay-Bridge-Device-Id', 'bridge-1')
      .expect(200);
    expect(response.body.data.packetResults[0].status).toBe('ACCEPTED');
  });
});

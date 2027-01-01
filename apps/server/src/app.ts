import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { errorHandler } from './middleware/error-handler.js';
import { createBridgeAuth } from './middleware/bridge-auth.js';
import { healthRouter } from './routes/health.js';
import { loadEnvironment } from './config/env.js';
import { loadRsaKeyManager } from './crypto/rsa-key-manager.js';
import { createCryptoRouter } from './routes/crypto.js';
import { createMeshRouter } from './routes/mesh.js';
import { createStatusRoutes } from './routes/status.js';
import { MeshSimulationService } from './services/mesh-simulation-service.js';
import { BridgeIngestionService } from './services/bridge-ingestion-service.js';
import { RedisCoordinator } from './services/redis-coordinator.js';
import { createBridgeRouter } from './routes/bridge.js';
import { createDemoRouter } from './routes/demo.js';
import { AccountModel } from './models/account.model.js';
import { TransactionModel } from './models/transaction.model.js';

export function createApp(
  input: NodeJS.ProcessEnv = process.env,
  meshSimulation = new MeshSimulationService(),
) {
  const app = express();
  const env = loadEnvironment(input);
  const rsaKeys = loadRsaKeyManager(env);

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));
  app.use(healthRouter);
  app.use(createCryptoRouter(rsaKeys, env));
  app.use('/api/status', createStatusRoutes());
  if (env.NODE_ENV !== 'production') {
    const bridgeAuth = createBridgeAuth(env);
    app.use(createMeshRouter(meshSimulation));
    const redis = new RedisCoordinator(env.REDIS_URL);
    const bridgeService = new BridgeIngestionService({ rsaKeys, redis });
    app.use(createBridgeRouter(env, bridgeService));
    app.use(createDemoRouter({ rsaKeys, meshService: meshSimulation, bridgeService }));

    app.get('/api/accounts', bridgeAuth, async (_request, response, next) => {
      try {
        const accounts = await AccountModel.find()
          .populate<{ ownerId: { userId: string; displayName: string } }>(
            'ownerId',
            'userId displayName',
          )
          .sort({ accountId: 1 })
          .exec();
        response.status(200).json({
          ok: true,
          data: {
            items: accounts.map((account) => ({
              accountId: account.accountId,
              vpa: account.vpa,
              ownerUserId: account.ownerId.userId,
              displayName: account.ownerId.displayName,
              currency: account.currency,
              balanceMinor: account.balanceMinor,
              status: account.status,
            })),
          },
          meta: { requestId: 'accounts' },
        });
      } catch (error) {
        next(error);
      }
    });
    app.get('/api/accounts/:accountId', bridgeAuth, async (request, response, next) => {
      try {
        const account = await AccountModel.findOne({ accountId: request.params.accountId }).exec();
        if (!account) {
          response.status(404).json({
            ok: false,
            error: { code: 'ACCOUNT_NOT_FOUND', message: 'Account not found' },
            meta: { requestId: request.params.accountId ?? '' },
          });
          return;
        }
        response.status(200).json({
          ok: true,
          data: {
            accountId: account.accountId,
            vpa: account.vpa,
            ownerUserId: account.ownerId.toString(),
            currency: account.currency,
            balanceMinor: account.balanceMinor,
            status: account.status,
          },
          meta: { requestId: account.accountId },
        });
      } catch (error) {
        next(error);
      }
    });
    app.get('/api/transactions', bridgeAuth, async (_request, response, next) => {
      try {
        const transactions = await TransactionModel.find()
          .sort({ createdAt: -1 })
          .limit(100)
          .exec();
        response.status(200).json({
          ok: true,
          data: {
            items: transactions.map((transaction) => ({
              transactionId: transaction.transactionId,
              instructionId: transaction.instructionId.toString(),
              senderAccountId: transaction.senderAccountId.toString(),
              recipientAccountId: transaction.recipientAccountId.toString(),
              bridgeUploadId: transaction.bridgeUploadId.toString(),
              amountMinor: transaction.amountMinor,
              currency: transaction.currency,
              ciphertextHash: transaction.ciphertextHash,
              status: transaction.status,
              failureCode: transaction.failureCode,
              createdAt: transaction.createdAt.toISOString(),
              settledAt: transaction.settledAt?.toISOString(),
              rejectedAt: transaction.rejectedAt?.toISOString(),
            })),
          },
          meta: { requestId: 'transactions' },
        });
      } catch (error) {
        next(error);
      }
    });
  }
  app.use(errorHandler);

  return app;
}

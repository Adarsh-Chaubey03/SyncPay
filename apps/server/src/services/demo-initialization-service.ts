import { AccountModel } from '../models/account.model.js';
import { DeviceModel } from '../models/device.model.js';
import { UserModel } from '../models/user.model.js';

const DEMO_ACCOUNTS = [
  {
    accountId: 'account-alice',
    userId: 'user-demo-alice',
    displayName: 'Alice',
    vpa: 'alice@demo',
    balanceMinor: 500_000,
  },
  {
    accountId: 'account-bob',
    userId: 'user-demo-bob',
    displayName: 'Bob',
    vpa: 'bob@demo',
    balanceMinor: 100_000,
  },
  {
    accountId: 'account-carol',
    userId: 'user-demo-carol',
    displayName: 'Carol',
    vpa: 'carol@demo',
    balanceMinor: 250_000,
  },
  {
    accountId: 'account-dave',
    userId: 'user-demo-dave',
    displayName: 'Dave',
    vpa: 'dave@demo',
    balanceMinor: 50_000,
  },
] as const;

export async function initializeDemoData(): Promise<void> {
  const users = new Map<string, string>();
  for (const demoAccount of DEMO_ACCOUNTS) {
    const user = await UserModel.findOneAndUpdate(
      { userId: demoAccount.userId },
      {
        $setOnInsert: {
          userId: demoAccount.userId,
          displayName: demoAccount.displayName,
          status: 'ACTIVE',
        },
      },
      {
        upsert: true,
        returnDocument: 'after',
        runValidators: true,
        setDefaultsOnInsert: true,
      },
    ).exec();
    users.set(demoAccount.userId, user._id.toString());

    const account = await AccountModel.findOneAndUpdate(
      { accountId: demoAccount.accountId },
      {
        $setOnInsert: {
          accountId: demoAccount.accountId,
          ownerId: user._id,
          vpa: demoAccount.vpa,
          currency: 'INR',
          balanceMinor: demoAccount.balanceMinor,
          status: 'ACTIVE',
        },
      },
      {
        upsert: true,
        returnDocument: 'after',
        runValidators: true,
        setDefaultsOnInsert: true,
      },
    ).exec();
    if (
      !account.ownerId.equals(user._id) ||
      account.vpa !== demoAccount.vpa ||
      account.currency !== 'INR'
    ) {
      throw new Error(`DEMO_ACCOUNT_CONFLICT:${demoAccount.accountId}`);
    }
  }

  const aliceId = users.get('user-demo-alice');
  if (!aliceId) throw new Error('DEMO_ACCOUNT_INITIALIZATION_FAILED');
  await DeviceModel.findOneAndUpdate(
    { deviceId: 'phone-bridge', ownerId: aliceId },
    {
      $setOnInsert: {
        deviceId: 'phone-bridge',
        ownerId: aliceId,
        status: 'ACTIVE',
        bridgeEnabled: true,
      },
    },
    {
      upsert: true,
      returnDocument: 'after',
      runValidators: true,
      setDefaultsOnInsert: true,
    },
  ).exec();
}

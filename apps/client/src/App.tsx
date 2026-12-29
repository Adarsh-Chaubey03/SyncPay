import { SHARED_PACKAGE } from '@syncpay/shared';

export default function App() {
  return (
    <main className="app-shell">
      <section>
        <p className="eyebrow">Development foundation</p>
        <h1>SyncPay</h1>
        <p>Pay anywhere. Sync when connected.</p>
        <p className="workspace-status">Shared package: {SHARED_PACKAGE.version}</p>
      </section>
    </main>
  );
}

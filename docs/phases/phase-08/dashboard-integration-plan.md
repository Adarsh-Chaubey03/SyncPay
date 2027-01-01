# Phase 8 Dashboard Integration Plan

## Overview

This document outlines the specific changes needed to integrate the Phase 8 synchronization service into the existing React dashboard.

## Current State

The App.tsx file already handles:
- Offline payment creation (Phase 5)
- Device registration
- Mesh simulation controls (Phase 6)
- Bridge collection and upload (Phase 7)
- Payment queue display

## Required Changes

### 1. Import and Initialize Sync Service

**Location:** Top of App.tsx

```typescript
import { PacketSyncService } from './offline/sync-service.js';

// After existing queue and paymentService initialization
const syncService = new PacketSyncService(
  queue,
  import.meta.env.VITE_API_BASE_URL,
  '' // Will be set from config.deviceId
);
```

### 2. Add Sync State Management

**Location:** State declarations in App component

```typescript
const [syncing, setSyncing] = useState(false);
const [syncError, setSyncError] = useState('');
const [syncStats, setSyncStats] = useState({
  total: 0,
  pending: 0,
  inProgress: 0,
  completed: 0,
  failed: 0,
});
const [lastSyncResult, setLastSyncResult] = useState<{
  synchronized: number;
  failed: number;
  skipped: number;
  errors: Array<{ packetId: string; error: string }>;
} | null>(null);
```

### 3. Update Device ID in Sync Service

**Location:** After config is loaded or updated

```typescript
useEffect(() => {
  if (config.deviceId) {
    // Update sync service with current device ID
    (syncService as any).deviceId = config.deviceId;
  }
}, [config.deviceId]);
```

### 4. Add Sync Handler

**Location:** Handler functions section

```typescript
async function handleManualSync(): Promise<void> {
  if (!config.deviceId) {
    setSyncError('Device ID not configured');
    return;
  }

  if (!online) {
    setSyncError('Cannot sync while offline');
    return;
  }

  setSyncing(true);
  setSyncError('');
  
  try {
    const result = await syncService.synchronize();
    setLastSyncResult(result);
    
    // Refresh queue to show updated sync status
    await refreshQueue();
    
    // Refresh sync stats
    const stats = await syncService.getSyncStatistics();
    setSyncStats(stats);
    
    if (result.synchronized > 0) {
      // Optionally refresh mesh state to see injected packets
      await refreshMeshState();
    }
  } catch (error) {
    setSyncError(error instanceof Error ? error.message : 'SYNC_FAILED');
  } finally {
    setSyncing(false);
  }
}
```

### 5. Add Automatic Sync on Connection

**Location:** Online/offline effect

```typescript
useEffect(() => {
  if (online && config.deviceId && registrationVerified) {
    // Optionally auto-sync when coming online
    // Uncomment to enable:
    // void handleManualSync();
  }
}, [online, config.deviceId, registrationVerified]);
```

### 6. Refresh Sync Stats Periodically

**Location:** New useEffect

```typescript
useEffect(() => {
  async function updateSyncStats() {
    try {
      const stats = await syncService.getSyncStatistics();
      setSyncStats(stats);
    } catch (error) {
      console.warn('Failed to update sync stats:', error);
    }
  }
  
  void updateSyncStats();
  const timer = setInterval(() => void updateSyncStats(), 5000);
  return () => clearInterval(timer);
}, []);
```

### 7. Add Sync Status Display Panel

**Location:** After payment creation section, before mesh simulation

```tsx
{/* Phase 8: Synchronization Panel */}
<section className="section">
  <h2>Packet Synchronization</h2>
  
  <div className="sync-status">
    <div className="stat">
      <span className="label">Total:</span>
      <span className="value">{syncStats.total}</span>
    </div>
    <div className="stat">
      <span className="label">Pending:</span>
      <span className="value pending">{syncStats.pending}</span>
    </div>
    <div className="stat">
      <span className="label">In Progress:</span>
      <span className="value in-progress">{syncStats.inProgress}</span>
    </div>
    <div className="stat">
      <span className="label">Completed:</span>
      <span className="value completed">{syncStats.completed}</span>
    </div>
    <div className="stat">
      <span className="label">Failed:</span>
      <span className="value failed">{syncStats.failed}</span>
    </div>
  </div>
  
  <button
    onClick={() => void handleManualSync()}
    disabled={syncing || !online || !config.deviceId || !registrationVerified}
    className="button primary"
  >
    {syncing ? 'Synchronizing...' : 'Sync Now'}
  </button>
  
  {syncError && (
    <div className="error">{syncError}</div>
  )}
  
  {lastSyncResult && (
    <div className="sync-result">
      <p>Last sync: {lastSyncResult.synchronized} synchronized, {lastSyncResult.failed} failed, {lastSyncResult.skipped} skipped</p>
      {lastSyncResult.errors.length > 0 && (
        <details>
          <summary>Errors ({lastSyncResult.errors.length})</summary>
          <ul>
            {lastSyncResult.errors.map((err) => (
              <li key={err.packetId}>
                {err.packetId}: {err.error}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )}
</section>
```

### 8. Update Queue Display with Sync Status

**Location:** Queued packets display section

```tsx
<div className="packet-list">
  {packets.map((packet) => (
    <div key={packet.packetId} className="packet-item">
      <div className="packet-header">
        <span className="packet-id">{packet.packetId}</span>
        <span className={`status-badge ${packet.status}`}>{packet.status}</span>
        {packet.syncStatus && (
          <span className={`sync-badge ${packet.syncStatus}`}>
            {packet.syncStatus}
          </span>
        )}
      </div>
      <div className="packet-details">
        <div>Instruction: {packet.instructionId}</div>
        <div>Created: {new Date(packet.createdAt).toLocaleString()}</div>
        <div>Expires: {new Date(packet.expiresAt).toLocaleString()}</div>
        {packet.lastSyncError && (
          <div className="sync-error">
            Last error: {packet.lastSyncError}
          </div>
        )}
        {packet.syncAttempts && packet.syncAttempts > 0 && (
          <div className="sync-attempts">
            Attempts: {packet.syncAttempts}
          </div>
        )}
      </div>
    </div>
  ))}
</div>
```

### 9. Add Status Query Function

**Location:** Handler functions section

```typescript
async function queryInstructionStatus(instructionId: string): Promise<void> {
  try {
    const baseUrl = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, '') ?? '';
    const response = await fetch(`${baseUrl}/api/status/instructions/${instructionId}`);
    
    if (!response.ok) {
      throw new Error(`Status query failed: ${response.status}`);
    }
    
    const status = await response.json();
    console.log('Instruction status:', status);
    
    // TODO: Display status in UI
    // Could add modal or status panel showing:
    // - Packet status
    // - Transaction status
    // - Settlement outcome
    // - Failure reason if rejected
    
  } catch (error) {
    console.error('Failed to query status:', error);
  }
}
```

### 10. Add CSS Styles

**Location:** apps/client/src/styles.css

```css
/* Sync Status Display */
.sync-status {
  display: flex;
  gap: 1rem;
  margin: 1rem 0;
  padding: 1rem;
  background: #f5f5f5;
  border-radius: 4px;
}

.sync-status .stat {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.sync-status .label {
  font-size: 0.875rem;
  color: #666;
}

.sync-status .value {
  font-size: 1.5rem;
  font-weight: bold;
  color: #333;
}

.sync-status .value.pending {
  color: #ff9800;
}

.sync-status .value.in-progress {
  color: #2196f3;
}

.sync-status .value.completed {
  color: #4caf50;
}

.sync-status .value.failed {
  color: #f44336;
}

/* Sync Badges */
.sync-badge {
  display: inline-block;
  padding: 0.25rem 0.5rem;
  font-size: 0.75rem;
  border-radius: 4px;
  font-weight: 500;
  text-transform: uppercase;
}

.sync-badge.PENDING {
  background: #fff3cd;
  color: #856404;
}

.sync-badge.IN_PROGRESS {
  background: #cfe2ff;
  color: #084298;
}

.sync-badge.COMPLETED {
  background: #d1e7dd;
  color: #0f5132;
}

.sync-badge.FAILED {
  background: #f8d7da;
  color: #842029;
}

/* Sync Result */
.sync-result {
  margin-top: 1rem;
  padding: 1rem;
  background: #e3f2fd;
  border-radius: 4px;
  border-left: 4px solid #2196f3;
}

.sync-result details {
  margin-top: 0.5rem;
}

.sync-result summary {
  cursor: pointer;
  font-weight: 500;
  color: #1976d2;
}

.sync-result ul {
  list-style: none;
  padding-left: 0;
  margin-top: 0.5rem;
}

.sync-result li {
  padding: 0.25rem 0;
  font-family: monospace;
  font-size: 0.875rem;
  color: #666;
}

/* Packet Sync Details */
.sync-error {
  color: #f44336;
  font-size: 0.875rem;
  margin-top: 0.25rem;
}

.sync-attempts {
  color: #ff9800;
  font-size: 0.875rem;
  margin-top: 0.25rem;
}
```

## Testing Checklist

After implementing these changes:

- [ ] Manual sync button appears and is clickable when online
- [ ] Sync button is disabled when offline or device not registered
- [ ] Sync stats display correctly
- [ ] Packet list shows sync status badges
- [ ] Sync errors are displayed clearly
- [ ] Mesh state updates after successful sync
- [ ] Queue refreshes after sync
- [ ] Failed packets show retry attempts
- [ ] Permanent failures are marked clearly
- [ ] Browser console shows no errors

## Implementation Notes

1. **Lazy Initialization**: The sync service device ID is updated from config, not passed in constructor
2. **Error Handling**: All async operations have try/catch blocks
3. **User Feedback**: Loading states and error messages are displayed clearly
4. **Performance**: Sync stats refresh every 5 seconds, not on every render
5. **Accessibility**: Buttons have proper disabled states and aria labels

## Future Enhancements

- [ ] Automatic sync on connection restore
- [ ] Progress bar for multi-packet sync
- [ ] Notification on sync completion
- [ ] Filter packets by sync status
- [ ] Retry failed packets individually
- [ ] Cancel in-progress sync operation
- [ ] Export sync logs for debugging

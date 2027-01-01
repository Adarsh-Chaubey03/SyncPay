# SyncPay Phase 8 — End-to-End Offline-to-Settlement Integration

## Objective

Phase 8 implements the complete simulated payment lifecycle from offline creation through final settlement, connecting all previous phases into a working end-to-end flow.

## Complete Lifecycle

```
Offline Creation (Phase 5)
  ↓
IndexedDB Queue
  ↓
Synchronization Service (Phase 8) ← Online/Offline Detection
  ↓
Backend Packet Acceptance (Phase 8)
  ↓
Mesh Injection & Forwarding (Phase 6)
  ↓
Bridge Collection (Phase 6)
  ↓
Bridge Ingestion (Phase 7)
  ↓
Simulated Settlement (Phase 7)
  ↓
Status Retrieval & Display (Phase 8)
```

## Scope

### Client-Side Synchronization Service

Implement a robust queue synchronization service that:

1. **Connectivity Detection**: Monitors browser online/offline events
2. **Manual Synchronization**: Supports user-triggered sync operations
3. **Eligibility Filtering**: Only syncs non-expired, non-duplicate packets
4. **Retry Logic**: Exponential backoff with jitter for failed uploads
5. **Idempotency**: Prevents duplicate synchronization attempts
6. **Transaction Safety**: Preserves packets until server confirms durable acceptance
7. **State Management**: Tracks synchronization status separately from mesh/settlement status

### Backend Packet Acceptance

Extend or create endpoints for secure packet acceptance:

1. **Packet Upload**: Accept encrypted packets from authenticated devices
2. **Validation**: Reuse existing cryptographic validation pipeline
3. **Mesh Injection**: Inject accepted packets into existing mesh simulation
4. **Idempotency**: Handle duplicate uploads gracefully
5. **Authorization**: Verify device ownership and registration

### Status Reconciliation

Connect client and server state:

1. **Status Endpoints**: Query packet, instruction, and transaction status
2. **Dashboard Integration**: Display complete lifecycle state
3. **Refresh Mechanism**: Pull authoritative status without page reload
4. **Error Handling**: Distinguish retriable from terminal failures

## Architecture Decisions

### Synchronization States

Client-side packets progress through:

- `QUEUED` — Persisted locally, pending sync
- `SYNC_PENDING` — Synchronization in progress
- `SYNC_FAILED` — Retriable sync failure
- `SYNC_ACKNOWLEDGED` — Server accepted packet
- `TTL_EXPIRED` — Expired before sync
- `DISCARDED` — User or system discarded

### Separation of Concerns

- **Local Queue**: Client IndexedDB, transient device-local state
- **Synchronization**: Client↔Backend transport acknowledgment
- **Mesh Transport**: Backend-only packet forwarding simulation
- **Financial Settlement**: Backend-only ledger operations

### Retry Strategy

- Initial retry: 1 second
- Exponential backoff: `min(60, baseDelay * 2^attempt)`
- Jitter: ±25% randomization
- Max retry window: Respect instruction expiry
- Terminal failures: No retry (invalid signature, expired instruction)

### Security Boundaries

- Device authentication: Development bearer token + device ID
- Packet validation: Full cryptographic verification
- Authorization: Registered device ownership
- No client-supplied status override: Server is authoritative

## Implementation Plan

### Phase 8.1: Client Synchronization Service

**Files to Create:**
- `apps/client/src/offline/sync-service.ts` — Core synchronization logic
- `apps/client/src/offline/sync-state.ts` — Synchronization state management

**Files to Modify:**
- `apps/client/src/offline/payment-queue.ts` — Add sync status tracking
- `apps/client/src/App.tsx` — Integrate sync controls and display

**Functionality:**
- Connectivity detection and event handling
- Manual and automatic synchronization triggers
- Exponential backoff retry with jitter
- Duplicate synchronization prevention
- IndexedDB sync state persistence

### Phase 8.2: Backend Packet Acceptance

**Files to Create:**
- `apps/server/src/routes/client-sync.ts` — Client synchronization endpoints
- `apps/server/src/services/client-sync-service.ts` — Packet acceptance logic

**Files to Modify:**
- `apps/server/src/app.ts` — Register new routes
- `apps/server/src/middleware/device-auth.ts` — Device authentication middleware

**Functionality:**
- `POST /api/sync/packets` — Accept encrypted packets from clients
- Device authentication and ownership verification
- Cryptographic validation reuse
- Mesh injection after acceptance
- Idempotent handling of duplicate uploads

### Phase 8.3: Status Reconciliation

**Files to Create:**
- `apps/client/src/services/status-service.ts` — Status query and reconciliation

**Files to Modify:**
- `apps/server/src/routes/status.ts` — Status query endpoints
- `apps/client/src/App.tsx` — Status display and refresh

**Functionality:**
- `GET /api/status/packets/:packetId` — Packet lifecycle status
- `GET /api/status/instructions/:instructionId` — Instruction and settlement status
- Client status reconciliation and display
- Real-time status updates without polling

### Phase 8.4: End-to-End Dashboard

**Files to Modify:**
- `apps/client/src/App.tsx` — Complete lifecycle UI

**Functionality:**
- Visual lifecycle timeline
- Synchronization controls (manual sync, retry)
- Status indicators (queued, syncing, settled, failed)
- Payment history with detailed status
- Error display and resolution guidance

### Phase 8.5: Integration Tests

**Files to Create:**
- `apps/server/tests/e2e-payment-lifecycle.test.ts` — Full lifecycle tests
- `apps/client/src/offline/sync-service.test.ts` — Sync service tests

**Test Coverage:**
- Offline creation → sync → mesh → settlement
- Retry after infrastructure failure
- Duplicate packet handling
- Expired packet rejection
- Insufficient balance rejection
- Concurrent synchronization prevention
- MongoDB transaction rollback scenarios

## API Contracts

### Client Synchronization

**POST /api/sync/packets**

Request:
```typescript
{
  packets: Array<{
    packetId: string;
    instructionId: string;
    ciphertextHash: string;
    encryptedEnvelope: EncryptedEnvelope;
    envelopeFingerprint: EnvelopeFingerprint;
    hopCount: number;
    ttlRemaining: number;
    expiresAt: string;
  }>;
}
```

Response:
```typescript
{
  accepted: Array<{
    packetId: string;
    instructionId: string;
    status: 'ACCEPTED' | 'DUPLICATE';
  }>;
  rejected: Array<{
    packetId: string;
    instructionId: string;
    failureCode: string;
  }>;
}
```

### Status Queries

**GET /api/status/instructions/:instructionId**

Response:
```typescript
{
  instructionId: string;
  packetStatus?: MeshPacketStatus;
  transactionStatus?: 'SETTLED' | 'REJECTED';
  transactionId?: string;
  failureCode?: string;
  settledAt?: string;
  rejectedAt?: string;
}
```

## Database Changes

### IndexedDB Schema v3

Add to `queuedPackets`:
- `syncStatus`: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED'
- `syncAttempts`: number
- `lastSyncAttempt`: Date
- `lastSyncError`: string | undefined

Index: `['syncStatus', 'lastSyncAttempt']` (non-unique)

### MongoDB

No schema changes required. Reuse:
- `MeshPacket` for transport state
- `PaymentInstruction` for verified instructions
- `Transaction` for settlement outcomes
- `IdempotencyRecord` for duplicate prevention

## Testing Requirements

### Unit Tests

- Synchronization service state transitions
- Retry backoff calculation
- Connectivity detection
- Queue eligibility filtering
- Device authentication middleware

### Integration Tests

- Client sync → backend acceptance
- Backend acceptance → mesh injection
- Mesh forwarding → bridge collection
- Bridge upload → settlement
- Status query and reconciliation

### End-to-End Tests

- Complete offline-to-settlement flow
- Retry after network failure
- Duplicate packet handling
- Expired packet rejection
- Insufficient balance handling
- Concurrent operations

## Security Considerations

1. **Device Authentication**: Development bearer token + registered device ID
2. **Packet Ownership**: Verify signing device ownership before acceptance
3. **Replay Prevention**: Reuse nonce uniqueness checks
4. **No Status Override**: Server state is authoritative
5. **Sensitive Data**: Never log plaintext amounts or decrypted instructions
6. **Rate Limiting**: Prevent sync flooding (future enhancement)

## Known Limitations

1. Development-only authentication mechanism
2. No real device identity federation
3. No real network transport (WiFi Direct, Bluetooth)
4. Simulation boundary clearly marked
5. MongoDB replica set required for settlement tests
6. No real money or bank integration

## Success Criteria

Phase 8 is complete when:

1. ✅ Offline payments can be created
2. ✅ Connectivity detection works
3. ✅ Manual synchronization succeeds
4. ✅ Retry with backoff functions correctly
5. ✅ Backend accepts and validates packets
6. ✅ Accepted packets enter mesh simulation
7. ✅ Bridges collect and upload packets
8. ✅ Settlement completes atomically
9. ✅ Client displays authoritative status
10. ✅ All tests pass (unit, integration, e2e)
11. ✅ CI pipeline succeeds
12. ✅ Documentation is updated

## Next Steps

After Phase 8:
- **Phase 9**: Enhanced error recovery and user notifications
- **Phase 10**: Performance optimization and metrics
- **Phase 11**: Multi-currency support
- **Phase 12**: Advanced mesh topology controls

# Payment and Transport State Machines

The machine definitions are exported from `packages/shared/src/state-machines.ts`. They are contracts, not an execution service. Each record stores only the state belonging to its own lifecycle; packet delivery does not imply payment validity, and an upload acknowledgement does not imply settlement.

## Payment instruction

The instruction lifecycle follows Phase 1's intent states. Its status describes creation and local preparation, not financial outcome.

```mermaid
stateDiagram-v2
  [*] --> CREATED
  CREATED --> SIGNED
  CREATED --> DISCARDED
  SIGNED --> ENCRYPTED
  SIGNED --> DISCARDED
  ENCRYPTED --> QUEUED
  ENCRYPTED --> DISCARDED
  QUEUED --> DISCARDED
  DISCARDED --> [*]
```

| State       | Meaning                                                                            | Authorized transition actor                                                          |
| ----------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `CREATED`   | A canonical intent record exists.                                                  | Sender-side payment workflow may sign or discard it.                                 |
| `SIGNED`    | A sender signature has been produced (verification is a later security operation). | Sender-side cryptographic workflow may encrypt or discard it.                        |
| `ENCRYPTED` | An encrypted packet representation is prepared.                                    | Sender-side packet workflow may queue or discard it.                                 |
| `QUEUED`    | The intent is ready for transport.                                                 | Sender-side queue policy may discard it; backend cannot rewrite intent history.      |
| `DISCARDED` | The intent will not be sent further, including local policy expiry/TTL exhaustion. | Sender-side queue policy or an authorized backend rejection/expiry policy. Terminal. |

No transition returns to an earlier state. Settlement and final failure are represented by `Transaction`, not copied into instruction state. Instruction expiry is a timestamp and does not by itself cause a state change; the authorized workflow must record the discard decision.

## Mesh packet transport

```mermaid
stateDiagram-v2
  [*] --> INJECTED
  INJECTED --> FORWARDING
  INJECTED --> TTL_EXPIRED
  FORWARDING --> RELAYED
  FORWARDING --> HELD_BY_BRIDGE
  FORWARDING --> TTL_EXPIRED
  RELAYED --> FORWARDING
  RELAYED --> HELD_BY_BRIDGE
  RELAYED --> TTL_EXPIRED
  HELD_BY_BRIDGE --> UPLOAD_PENDING
  HELD_BY_BRIDGE --> TTL_EXPIRED
  UPLOAD_PENDING --> UPLOAD_ACKNOWLEDGED
  UPLOAD_PENDING --> UPLOAD_FAILED
  UPLOAD_FAILED --> UPLOAD_PENDING
  UPLOAD_ACKNOWLEDGED --> [*]
  TTL_EXPIRED --> [*]
```

| State                 | Meaning                                              | Authorized transition actor                                |
| --------------------- | ---------------------------------------------------- | ---------------------------------------------------------- |
| `INJECTED`            | Packet enters simulated mesh transport.              | Sender device/mesh simulator.                              |
| `FORWARDING`          | A relay is handling a forwarding attempt.            | Mesh simulator/relay.                                      |
| `RELAYED`             | A transport copy was forwarded to another node.      | Mesh simulator/relay.                                      |
| `HELD_BY_BRIDGE`      | Bridge-capable device holds a packet.                | Mesh simulator/bridge device.                              |
| `UPLOAD_PENDING`      | Bridge is attempting upload.                         | Authenticated bridge workflow.                             |
| `UPLOAD_ACKNOWLEDGED` | Backend acknowledged receipt of the upload envelope. | Backend transport boundary. Terminal transport state only. |
| `UPLOAD_FAILED`       | Upload attempt failed and can be retried.            | Backend transport boundary/bridge retry workflow.          |
| `TTL_EXPIRED`         | Hop budget is exhausted and forwarding stops.        | Mesh simulator/relay. Terminal transport state.            |

The only retry transition is `UPLOAD_FAILED` to `UPLOAD_PENDING`. Upload acknowledgement is not proof of signature validation, account authorization, or successful financial settlement.

## Transaction ledger

```mermaid
stateDiagram-v2
  [*] --> PENDING
  PENDING --> SETTLED
  PENDING --> REJECTED
  SETTLED --> [*]
  REJECTED --> [*]
```

| State      | Meaning                                                                 | Authorized transition actor                                                   |
| ---------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `PENDING`  | A durable processing outcome exists but has no final ledger result yet. | Backend processing coordinator may request settlement or rejection.           |
| `SETTLED`  | Atomic debit, credit, and transaction record committed.                 | Settlement service, only inside the successful MongoDB transaction. Terminal. |
| `REJECTED` | Processing ended without balance mutation, with a failure code.         | Backend validation/settlement coordinator. Terminal.                          |

No transition exists from either terminal state, nor directly from `PENDING` back to `PENDING`. A retry/recovery policy must use the durable idempotency record and must not overwrite an established terminal outcome.

## Rejected transitions and enforcement

Every transition absent from the exported adjacency maps is invalid. The maps are descriptive definitions only; Phase 3 does not provide authorization checks or transition mutation functions. Future services must enforce actor authority, compare-and-set the expected current state, persist the state and audit metadata, and use MongoDB transactions for ledger state changes. A MongoDB enum validator constrains allowed values but does not enforce transition history.

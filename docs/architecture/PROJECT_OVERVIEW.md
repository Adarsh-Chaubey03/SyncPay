# SyncPay Project Overview

## Purpose

SyncPay is an offline-first, UPI-inspired peer-to-peer payment simulation. It demonstrates how a sender can create a signed and encrypted payment instruction without internet access, carry it through nearby simulated devices, and upload it through an internet-connected bridge for deferred server-side validation and simulated settlement.

This project is a software demonstration, not an NPCI integration or a real financial product.

## Problem and Motivation

Conventional payment systems require connectivity because the sender, payment service, account ledger, and receiver-side notification all depend on reaching an online backend. A network outage or lack of service therefore prevents both payment creation and settlement.

SyncPay separates:

- **Offline authorization request creation**: the sender creates a payment instruction on a device.
- **Packet delivery**: nearby devices act as transient relays in a TTL-bounded mesh.
- **Deferred settlement**: an online bridge uploads the packet and the backend updates the simulated ledger.

Mesh propagation is useful because it provides several short-range delivery paths and does not require every participant to have internet access. It does not make a payment financially valid until backend processing succeeds.

## What SyncPay Demonstrates

- User-visible offline payment creation.
- Hybrid RSA and AES-GCM confidentiality and integrity.
- Ed25519 instruction signatures for sender authenticity.
- TTL-based mesh gossip between simulated devices.
- Queueing and bridge upload behavior.
- SHA-256 ciphertext fingerprinting for duplicate detection.
- Redis coordination with MongoDB as the durable settlement source of truth.
- Atomic debit and credit behavior in a replica-set-capable MongoDB deployment.
- Packet acknowledgement separate from financial settlement.
- A React dashboard for mesh, account, bridge, and transaction state.

## What SyncPay Does Not Demonstrate

- Real bank or NPCI integration.
- Real-world Bluetooth Low Energy or Wi-Fi Direct communication.
- Regulation-compliant KYC, AML, fraud, or dispute handling.
- A production hardware security module or carrier-grade key management.
- Guaranteed prevention of offline double-spending.
- An authoritative global account balance that can be checked while a device is offline.
- Guaranteed delivery or real-time settlement across disconnected periods.

## Major Actors

| Actor | Responsibility | Must not be responsible for |
|---|---|---|
| Sender | Create, sign, encrypt, and queue a payment instruction. | Settling the account or modifying the durable ledger. |
| Receiver | Identify the intended account and receive final status. | Authorizing debit or claiming packet success by possession alone. |
| Relay device | Store and forward mesh copies for a limited TTL. | Decrypting payment content or authorizing settlement. |
| Bridge device | Collect packets it holds and upload them to the backend. | Deciding whether a payment is valid or mutating balances. |
| Backend ingestion service | Authenticate the bridge request, deduplicate, decrypt, validate, and coordinate settlement. | Acting on relay or packet metadata without validating the instruction. |
| Cryptography and identity service | Manage keys, signatures, verification, encryption, and decryption. | Treating confidentiality as proof of sender identity. |
| Account and settlement services | Apply validated debit/credit operations atomically. | Accepting unvalidated or duplicate instructions. |
| MongoDB | Hold durable users, accounts, instructions, packets, uploads, transactions, and idempotency records. | Serving as a transient coordination cache. |
| Redis | Coordinate distributed duplicate claims and short-lived operational state. | Be the source of truth for settled balances or transactions. |
| React dashboard | Display state and user actions. | Performing cryptographic trust decisions or ledger updates. |

## Conceptual Boundaries

Four concepts must remain distinct:

1. **PaymentInstruction**: the structured, signed payment intent.
2. **MeshPacket**: the encrypted delivery envelope and routing metadata.
3. **BridgeUpload**: evidence that a bridge attempted delivery to the backend.
4. **Transaction**: the final ledger outcome created only after backend processing.

A bridge acknowledgement means the backend received a valid upload envelope. It does not mean the instruction has settled or that the receiver is credited.

## Technical Challenge

The project must join five difficult concerns: intermittent connectivity, packet confidentiality and integrity, sender authenticity, exactly-once duplicate handling, and atomic settlement. Offline operation removes the ability to perform a live balance check and makes stale-balance double-spending a fundamental limitation. The system can detect repeated delivery of the same ciphertext, but it cannot prevent several distinct instructions from being created against the same offline balance.

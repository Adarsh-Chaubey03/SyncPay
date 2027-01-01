import { Router } from 'express';
import { MeshPacketModel } from '../models/mesh-packet.model.js';
import { PaymentInstructionModel } from '../models/payment-instruction.model.js';
import { TransactionModel } from '../models/transaction.model.js';
import type { MeshPacketStatus } from '@syncpay/shared';

type InstructionStatusResponse = {
  instructionId: string;
  packetStatus?: MeshPacketStatus;
  transactionStatus?: 'SETTLED' | 'REJECTED' | 'PENDING';
  transactionId?: string;
  failureCode?: string;
  settledAt?: string;
  rejectedAt?: string;
};

type PacketStatusResponse = {
  packetId: string;
  instructionId: string;
  status: MeshPacketStatus;
  hopCount: number;
  ttlRemaining: number;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
};

export function createStatusRoutes(): Router {
  const router = Router();

  /**
   * GET /api/status/instructions/:instructionId
   * Query authoritative instruction and settlement status
   */
  router.get('/instructions/:instructionId', async (req, res, next) => {
    try {
      const { instructionId } = req.params;

      // Find the instruction
      const instruction = await PaymentInstructionModel.findOne({ instructionId }).exec();
      if (!instruction) {
        res.status(404).json({ error: 'INSTRUCTION_NOT_FOUND' });
        return;
      }

      // Find associated packet
      const packet = await MeshPacketModel.findOne({ instructionId: instruction._id }).exec();

      // Find associated transaction
      const transaction = await TransactionModel.findOne({ instructionId: instruction._id }).exec();

      const response: InstructionStatusResponse = {
        instructionId,
        packetStatus: packet?.status,
        transactionStatus: transaction?.status,
        transactionId: transaction?.transactionId,
        failureCode: transaction?.failureCode ?? undefined,
        settledAt: transaction?.settledAt?.toISOString(),
        rejectedAt: transaction?.rejectedAt?.toISOString(),
      };

      res.status(200).json(response);
    } catch (error) {
      next(error);
    }
  });

  /**
   * GET /api/status/packets/:packetId
   * Query packet lifecycle status
   */
  router.get('/packets/:packetId', async (req, res, next) => {
    try {
      const { packetId } = req.params;

      const packet = await MeshPacketModel.findOne({ packetId }).exec();
      if (!packet) {
        res.status(404).json({ error: 'PACKET_NOT_FOUND' });
        return;
      }

      const instruction = await PaymentInstructionModel.findById(packet.instructionId).exec();
      if (!instruction) {
        res.status(500).json({ error: 'INSTRUCTION_NOT_FOUND' });
        return;
      }

      const response: PacketStatusResponse = {
        packetId: packet.packetId,
        instructionId: instruction.instructionId,
        status: packet.status,
        hopCount: packet.hopCount,
        ttlRemaining: packet.ttlRemaining,
        expiresAt: new Date(instruction.expiresAt).toISOString(),
        createdAt: packet.createdAt!.toISOString(),
        updatedAt: packet.updatedAt!.toISOString(),
      };

      res.status(200).json(response);
    } catch (error) {
      next(error);
    }
  });

  return router;
}

import type { IsoDateTime, ResourceId } from './common.js';
import type { BridgePacketUploadItem } from './mesh-packet.js';

export type BridgeUploadStatus = 'RECEIVED' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

export type BridgeUploadRequest = {
  packets: BridgePacketUploadItem[];
};

export type BridgeUpload = {
  uploadId: ResourceId;
  bridgeDeviceId: ResourceId;
  packetIds: ResourceId[];
  status: BridgeUploadStatus;
  receivedAt: IsoDateTime;
  completedAt?: IsoDateTime;
  failureCode?: string;
};

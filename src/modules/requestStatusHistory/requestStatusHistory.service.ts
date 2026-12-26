import type { Types } from 'mongoose';
import {
  RequestStatusHistory,
  type IRequestStatusHistory,
  type RequestStatus,
} from './requestStatusHistory.model.js';

export interface RequestStatusHistoryDTO {
  id: string;
  requestId: string;
  status: RequestStatus;
  changedBy: string;
  changedByRole: 'CUSTOMER' | 'OPERATOR' | 'ADMIN';
  location: string | null;
  note: string | null;
  createdAt: Date;
}

export function toStatusHistoryDTO(
  doc: IRequestStatusHistory,
): RequestStatusHistoryDTO {
  return {
    id: String(doc._id),
    requestId: String(doc.requestId),
    status: doc.status,
    changedBy: String(doc.changedBy),
    changedByRole: doc.changedByRole,
    location: doc.location ?? null,
    note: doc.note ?? null,
    createdAt: doc.createdAt,
  };
}

export async function getHistoryByRequestId(
  requestId: Types.ObjectId,
): Promise<RequestStatusHistoryDTO[]> {
  const docs = await RequestStatusHistory.find({ requestId }).sort({
    createdAt: 1,
  });
  return docs.map(toStatusHistoryDTO);
}

import { Schema, model, type ClientSession, type Document, type Types } from 'mongoose';

export const REQUEST_STATUSES = [
  'REQUESTED',
  'APPROVED',
  'REJECTED',
  'SCHEDULED',
  'COLLECTED',
  'AWAITING_PAYMENT',
  'PAID',
  'COMPLETED',
  'CANCELLED',
] as const;

export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export type ChangedByRole = 'CUSTOMER' | 'OPERATOR' | 'ADMIN';

export interface IRequestStatusHistory extends Document {
  requestId: Types.ObjectId;
  status: RequestStatus;
  changedBy: Types.ObjectId;
  changedByRole: ChangedByRole;
  location?: string;
  note?: string;
  createdAt: Date;
}

const requestStatusHistorySchema = new Schema<IRequestStatusHistory>(
  {
    requestId: {
      type: Schema.Types.ObjectId,
      ref: 'CollectionRequest',
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: REQUEST_STATUSES,
      required: true,
    },
    changedBy: {
      type: Schema.Types.ObjectId,
      required: true,
    },
    changedByRole: {
      type: String,
      enum: ['CUSTOMER', 'OPERATOR', 'ADMIN'],
      required: true,
    },
    location: {
      type: String,
      trim: true,
    },
    note: {
      type: String,
      trim: true,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    versionKey: false,
  },
);

requestStatusHistorySchema.index({ requestId: 1, createdAt: 1 });

export const RequestStatusHistory = model<IRequestStatusHistory>(
  'RequestStatusHistory',
  requestStatusHistorySchema,
);

export interface CreateStatusHistoryInput {
  requestId: Types.ObjectId;
  status: RequestStatus;
  changedBy: Types.ObjectId;
  changedByRole: ChangedByRole;
  location?: string;
  note?: string;
}

export async function recordStatusHistory(
  input: CreateStatusHistoryInput,
  session?: ClientSession,
): Promise<IRequestStatusHistory> {
  const [created] = await RequestStatusHistory.create([input], { session });
  return created;
}

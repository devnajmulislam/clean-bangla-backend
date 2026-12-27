import { Schema, model, type Document, type Types } from 'mongoose';

export const PAYMENT_RECORD_STATUSES = [
  'INITIATED',
  'PENDING',
  'PAID',
  'FAILED',
  'CANCELLED',
] as const;

export type PaymentRecordStatus = (typeof PAYMENT_RECORD_STATUSES)[number];

export interface IPayment extends Document {
  transactionId: string;
  requestId: Types.ObjectId;
  requestNumber: string;
  customerId: Types.ObjectId;
  amount: number;
  currency: string;
  status: PaymentRecordStatus;
  gateway: 'SSLCOMMERZ';
  sessionKey: string | null;
  valId: string | null;
  bankTranId: string | null;
  cardType: string | null;
  gatewayStatus: string | null;
  gatewayResponse: Record<string, unknown> | null;
  isDemo?: boolean;
  paidAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const paymentSchema = new Schema<IPayment>(
  {
    transactionId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    requestId: {
      type: Schema.Types.ObjectId,
      ref: 'CollectionRequest',
      required: true,
    },
    requestNumber: {
      type: String,
      required: true,
      trim: true,
    },
    customerId: {
      type: Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 0.01,
    },
    currency: {
      type: String,
      required: true,
      default: 'BDT',
      uppercase: true,
      trim: true,
    },
    status: {
      type: String,
      enum: PAYMENT_RECORD_STATUSES,
      default: 'INITIATED',
      index: true,
    },
    gateway: {
      type: String,
      enum: ['SSLCOMMERZ'],
      default: 'SSLCOMMERZ',
    },
    sessionKey: { type: String, default: null },
    valId: { type: String, default: null },
    bankTranId: { type: String, default: null },
    cardType: { type: String, default: null },
    gatewayStatus: { type: String, default: null },
    gatewayResponse: { type: Schema.Types.Mixed, default: null },
    isDemo: { type: Boolean, default: false },
    paidAt: { type: Date, default: null },
  },
  {
    timestamps: true,
  },
);

paymentSchema.index({ customerId: 1, createdAt: -1 });
// Guarantee at most one PAID transaction per collection request
paymentSchema.index(
  { requestId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'PAID' },
  },
);

export const Payment = model<IPayment>('Payment', paymentSchema);

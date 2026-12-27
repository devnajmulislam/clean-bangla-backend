import { Schema, model, type Document, type Types } from 'mongoose';
import {
  REQUEST_STATUSES,
  type RequestStatus,
} from '../requestStatusHistory/requestStatusHistory.model.js';

export const PAYMENT_STATUSES = ['UNPAID', 'PENDING', 'PAID', 'FAILED'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PROCESSING_STATUSES = ['PENDING', 'PROCESSED'] as const;
export type ProcessingStatus = (typeof PROCESSING_STATUSES)[number];

export interface IWasteItemSnapshot {
  categoryId: Types.ObjectId;
  categoryName: string;
  categoryImage: string;
  estimatedWeight: number;
  pricePerKg: number;
  estimatedFee: number;
  actualWeight: number | null;
  finalFee: number | null;
  recyclableWeight: number | null;
  nonRecyclableWeight: number | null;
  processingStatus: ProcessingStatus;
  processingNotes: string | null;
  recyclingCenter: string | null;
  processedAt: Date | null;
  processedBy: Types.ObjectId | null;
}

export interface IPickupAddress {
  addressDetails: string;
  city: string;
  district: string;
  serviceAreaId: Types.ObjectId;
  serviceAreaName: string;
}

export interface ICollectionRequest extends Document {
  requestNumber: string;
  customerId: Types.ObjectId;
  assignedOperatorId: Types.ObjectId | null;
  wasteItems: IWasteItemSnapshot[];
  pickupAddress: IPickupAddress;
  preferredPickupDate: Date;
  preferredPickupTime: string;
  specialInstructions: string | null;
  description: string | null;
  wasteImage: string | null;
  wasteImagePublicId?: string | null;
  estimatedTotalWeight: number;
  estimatedTotalFee: number;
  idempotencyKey?: string | null;
  submissionFingerprint?: string | null;
  isDemo?: boolean;
  actualTotalWeight: number | null;
  finalTotalFee: number | null;
  collectionProofImage: string | null;
  collectionNotes: string | null;
  collectionDate: Date | null;
  rejectionReason: string | null;
  requestStatus: RequestStatus;
  paymentStatus: PaymentStatus;
  createdAt: Date;
  updatedAt: Date;
}

const wasteItemSnapshotSchema = new Schema<IWasteItemSnapshot>(
  {
    categoryId: {
      type: Schema.Types.ObjectId,
      ref: 'WasteCategory',
      required: true,
    },
    categoryName: { type: String, required: true, trim: true },
    categoryImage: { type: String, required: true, trim: true },
    estimatedWeight: { type: Number, required: true, min: 0.01 },
    pricePerKg: { type: Number, required: true, min: 0.01 },
    estimatedFee: { type: Number, required: true, min: 0 },
    actualWeight: { type: Number, default: null },
    finalFee: { type: Number, default: null },
    recyclableWeight: { type: Number, default: null },
    nonRecyclableWeight: { type: Number, default: null },
    processingStatus: {
      type: String,
      enum: PROCESSING_STATUSES,
      default: 'PENDING',
    },
    processingNotes: { type: String, default: null },
    recyclingCenter: { type: String, default: null },
    processedAt: { type: Date, default: null },
    processedBy: { type: Schema.Types.ObjectId, default: null },
  },
  { _id: false },
);

const pickupAddressSchema = new Schema<IPickupAddress>(
  {
    addressDetails: { type: String, required: true, trim: true },
    city: { type: String, required: true, trim: true },
    district: { type: String, required: true, trim: true },
    serviceAreaId: {
      type: Schema.Types.ObjectId,
      ref: 'ServiceArea',
      required: true,
    },
    serviceAreaName: { type: String, required: true, trim: true },
  },
  { _id: false },
);

const collectionRequestSchema = new Schema<ICollectionRequest>(
  {
    requestNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    customerId: {
      type: Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    assignedOperatorId: {
      type: Schema.Types.ObjectId,
      default: null,
      index: true,
    },
    wasteItems: {
      type: [wasteItemSnapshotSchema],
      required: true,
    },
    pickupAddress: {
      type: pickupAddressSchema,
      required: true,
    },
    preferredPickupDate: {
      type: Date,
      required: true,
    },
    preferredPickupTime: {
      type: String,
      required: true,
      trim: true,
    },
    specialInstructions: { type: String, default: null, trim: true },
    description: { type: String, default: null, trim: true },
    wasteImage: { type: String, default: null, trim: true },
    wasteImagePublicId: { type: String, default: null, trim: true },
    estimatedTotalWeight: { type: Number, required: true, min: 0.01 },
    estimatedTotalFee: { type: Number, required: true, min: 0 },
    idempotencyKey: { type: String, default: null },
    submissionFingerprint: { type: String, default: null },
    isDemo: { type: Boolean, default: false },
    actualTotalWeight: { type: Number, default: null },
    finalTotalFee: { type: Number, default: null },
    collectionProofImage: { type: String, default: null },
    collectionNotes: { type: String, default: null },
    collectionDate: { type: Date, default: null },
    rejectionReason: { type: String, default: null },
    requestStatus: {
      type: String,
      enum: REQUEST_STATUSES,
      default: 'REQUESTED',
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: 'UNPAID',
      index: true,
    },
  },
  {
    timestamps: true,
  },
);

collectionRequestSchema.index({ customerId: 1, createdAt: -1 });

export const CollectionRequest = model<ICollectionRequest>(
  'CollectionRequest',
  collectionRequestSchema,
);

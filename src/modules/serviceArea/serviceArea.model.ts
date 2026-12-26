import { Schema, model, type Document } from 'mongoose';

export interface IServiceArea extends Document {
  name: string;
  city: string;
  district: string;
  description?: string;
  normalizedKey: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const serviceAreaSchema = new Schema<IServiceArea>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    city: {
      type: String,
      required: true,
      trim: true,
    },
    district: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      required: false,
      trim: true,
    },
    normalizedKey: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  },
);

export const ServiceArea = model<IServiceArea>(
  'ServiceArea',
  serviceAreaSchema,
);

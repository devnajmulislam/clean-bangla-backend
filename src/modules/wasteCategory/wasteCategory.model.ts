import { Schema, model, type Document } from 'mongoose';

export interface IWasteCategory extends Document {
  name: string;
  normalizedName: string;
  description: string;
  image: string;
  imagePublicId?: string;
  acceptedWaste: string[];
  pricePerKg: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const wasteCategorySchema = new Schema<IWasteCategory>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    normalizedName: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    description: {
      type: String,
      required: true,
      trim: true,
    },
    image: {
      type: String,
      required: true,
      trim: true,
    },
    imagePublicId: {
      type: String,
      required: false,
      trim: true,
    },
    acceptedWaste: {
      type: [String],
      required: true,
      default: [],
    },
    pricePerKg: {
      type: Number,
      required: true,
      min: 0.01,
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

export const WasteCategory = model<IWasteCategory>(
  'WasteCategory',
  wasteCategorySchema,
);

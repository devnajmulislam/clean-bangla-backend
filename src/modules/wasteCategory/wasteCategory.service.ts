import mongoose from 'mongoose';
import AppError from '../../errors/AppError.js';
import { deleteCloudinaryImage } from '../../utils/cloudinary.js';
import {
  WasteCategory,
  type IWasteCategory,
} from './wasteCategory.model.js';
import type {
  CreateWasteCategoryInput,
  ListWasteCategoriesQuery,
  UpdateWasteCategoryInput,
} from './wasteCategory.validation.js';

export interface WasteCategoryDTO {
  id: string;
  name: string;
  description: string;
  image: string;
  acceptedWaste: string[];
  pricePerKg: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function toDTO(doc: IWasteCategory): WasteCategoryDTO {
  return {
    id: String(doc._id),
    name: doc.name,
    description: doc.description,
    image: doc.image,
    acceptedWaste: doc.acceptedWaste,
    pricePerKg: doc.pricePerKg,
    isActive: doc.isActive,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function parseObjectId(id: string): mongoose.Types.ObjectId {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(400, 'Invalid waste category ID');
  }
  return new mongoose.Types.ObjectId(id);
}

export const createCategory = async (
  payload: CreateWasteCategoryInput,
): Promise<WasteCategoryDTO> => {
  const normalizedName = payload.name.trim().toLowerCase();

  const existing = await WasteCategory.findOne({ normalizedName });
  if (existing) {
    if (payload.imagePublicId) {
      await deleteCloudinaryImage(payload.imagePublicId);
    }
    throw new AppError(409, 'A waste category with this name already exists');
  }

  try {
    const created = await WasteCategory.create({
      name: payload.name,
      normalizedName,
      description: payload.description,
      image: payload.image,
      ...(payload.imagePublicId ? { imagePublicId: payload.imagePublicId } : {}),
      acceptedWaste: payload.acceptedWaste,
      pricePerKg: payload.pricePerKg,
      isActive: true,
    });
    return toDTO(created);
  } catch (error) {
    if (payload.imagePublicId) {
      await deleteCloudinaryImage(payload.imagePublicId);
    }
    throw error;
  }
};

export const listCategories = async (
  query: ListWasteCategoriesQuery,
  onlyActive: boolean,
) => {
  const filter: Record<string, unknown> = {};

  if (onlyActive) {
    filter.isActive = true;
  } else if (query.isActive !== undefined) {
    filter.isActive = query.isActive === 'true';
  }

  if (query.search) {
    const regex = new RegExp(
      query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
      'i',
    );
    filter.$or = [
      { name: regex },
      { description: regex },
      { acceptedWaste: regex },
    ];
  }

  const skip = (query.page - 1) * query.limit;
  const sortDirection = query.sortOrder === 'asc' ? 1 : -1;

  const [docs, total] = await Promise.all([
    WasteCategory.find(filter)
      .sort({ [query.sortBy]: sortDirection })
      .skip(skip)
      .limit(query.limit),
    WasteCategory.countDocuments(filter),
  ]);

  return {
    data: docs.map(toDTO),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    },
  };
};

export const getCategoryById = async (
  id: string,
  onlyActive: boolean,
): Promise<WasteCategoryDTO> => {
  const objectId = parseObjectId(id);
  const filter: Record<string, unknown> = { _id: objectId };
  if (onlyActive) {
    filter.isActive = true;
  }

  const doc = await WasteCategory.findOne(filter);
  if (!doc) {
    throw new AppError(404, 'Waste category not found');
  }

  return toDTO(doc);
};

export const updateCategory = async (
  id: string,
  payload: UpdateWasteCategoryInput,
): Promise<WasteCategoryDTO> => {
  const objectId = parseObjectId(id);
  const existing = await WasteCategory.findById(objectId);
  if (!existing) {
    if (payload.imagePublicId) {
      await deleteCloudinaryImage(payload.imagePublicId);
    }
    throw new AppError(404, 'Waste category not found');
  }

  const updateFields: Record<string, unknown> = {};

  if (payload.name !== undefined) {
    const normalizedName = payload.name.trim().toLowerCase();
    const duplicate = await WasteCategory.findOne({
      normalizedName,
      _id: { $ne: objectId },
    });
    if (duplicate) {
      if (payload.imagePublicId) {
        await deleteCloudinaryImage(payload.imagePublicId);
      }
      throw new AppError(409, 'A waste category with this name already exists');
    }
    updateFields.name = payload.name;
    updateFields.normalizedName = normalizedName;
  }

  if (payload.description !== undefined) {
    updateFields.description = payload.description;
  }
  if (payload.image !== undefined) {
    updateFields.image = payload.image;
  }
  if (payload.imagePublicId !== undefined) {
    updateFields.imagePublicId = payload.imagePublicId;
  }
  if (payload.acceptedWaste !== undefined) {
    updateFields.acceptedWaste = payload.acceptedWaste;
  }
  if (payload.pricePerKg !== undefined) {
    updateFields.pricePerKg = payload.pricePerKg;
  }

  const previousPublicId = existing.imagePublicId;
  const updated = await WasteCategory.findByIdAndUpdate(
    objectId,
    { $set: updateFields },
    { new: true, runValidators: true },
  );

  if (!updated) {
    throw new AppError(404, 'Waste category not found');
  }

  if (
    payload.imagePublicId &&
    previousPublicId &&
    previousPublicId !== payload.imagePublicId
  ) {
    await deleteCloudinaryImage(previousPublicId);
  }

  return toDTO(updated);
};

export const updateCategoryStatus = async (
  id: string,
  isActive: boolean,
): Promise<WasteCategoryDTO> => {
  const objectId = parseObjectId(id);
  const updated = await WasteCategory.findByIdAndUpdate(
    objectId,
    { $set: { isActive } },
    { new: true },
  );

  if (!updated) {
    throw new AppError(404, 'Waste category not found');
  }

  return toDTO(updated);
};

export const deleteCategory = async (id: string): Promise<void> => {
  const objectId = parseObjectId(id);
  const existing = await WasteCategory.findById(objectId);

  if (!existing) {
    throw new AppError(404, 'Waste category not found');
  }

  const db = mongoose.connection.db;
  if (db) {
    const collections = await db
      .listCollections({ name: /^collectionrequests$/i })
      .toArray();

    const refFilter = {
      $or: [
        { 'wasteItems.categoryId': objectId },
        { 'wasteItems.categoryId': String(objectId) },
        { categoryId: objectId },
        { categoryId: String(objectId) },
        { wasteCategoryId: objectId },
        { wasteCategoryId: String(objectId) },
      ],
    };

    for (const col of collections) {
      const used = await db
        .collection(col.name)
        .findOne(refFilter, { projection: { _id: 1 } });
      if (used) {
        throw new AppError(
          409,
          'Cannot delete waste category used in existing collection requests. Deactivate it instead.',
        );
      }
    }
  }

  await WasteCategory.deleteOne({ _id: objectId });

  if (existing.imagePublicId) {
    await deleteCloudinaryImage(existing.imagePublicId);
  }
};

import mongoose from 'mongoose';
import AppError from '../../errors/AppError.js';
import { ServiceArea, type IServiceArea } from './serviceArea.model.js';
import type {
  CreateServiceAreaInput,
  ListServiceAreasQuery,
  UpdateServiceAreaInput,
} from './serviceArea.validation.js';

export interface ServiceAreaDTO {
  id: string;
  name: string;
  city: string;
  district: string;
  description: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function toDTO(doc: IServiceArea): ServiceAreaDTO {
  return {
    id: String(doc._id),
    name: doc.name,
    city: doc.city,
    district: doc.district,
    description: doc.description ?? null,
    isActive: doc.isActive,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function buildNormalizedKey(
  name: string,
  city: string,
  district: string,
): string {
  return `${name.trim().toLowerCase()}::${city.trim().toLowerCase()}::${district.trim().toLowerCase()}`;
}

function parseObjectId(id: string): mongoose.Types.ObjectId {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(400, 'Invalid service area ID');
  }
  return new mongoose.Types.ObjectId(id);
}

export const createArea = async (
  payload: CreateServiceAreaInput,
): Promise<ServiceAreaDTO> => {
  const normalizedKey = buildNormalizedKey(
    payload.name,
    payload.city,
    payload.district,
  );

  const existing = await ServiceArea.findOne({ normalizedKey });
  if (existing) {
    throw new AppError(
      409,
      'This service area already exists in the specified city and district',
    );
  }

  const created = await ServiceArea.create({
    name: payload.name,
    city: payload.city,
    district: payload.district,
    ...(payload.description ? { description: payload.description } : {}),
    normalizedKey,
    isActive: true,
  });

  return toDTO(created);
};

export const listAreas = async (
  query: ListServiceAreasQuery,
  onlyActive: boolean,
) => {
  const filter: Record<string, unknown> = {};

  if (onlyActive) {
    filter.isActive = true;
  } else if (query.isActive !== undefined) {
    filter.isActive = query.isActive === 'true';
  }

  if (query.city) {
    filter.city = new RegExp(
      `^${query.city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
      'i',
    );
  }

  if (query.district) {
    filter.district = new RegExp(
      `^${query.district.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
      'i',
    );
  }

  if (query.search) {
    const regex = new RegExp(
      query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
      'i',
    );
    filter.$or = [
      { name: regex },
      { city: regex },
      { district: regex },
      { description: regex },
    ];
  }

  const skip = (query.page - 1) * query.limit;
  const sortDirection = query.sortOrder === 'asc' ? 1 : -1;

  const [docs, total] = await Promise.all([
    ServiceArea.find(filter)
      .sort({ [query.sortBy]: sortDirection })
      .skip(skip)
      .limit(query.limit),
    ServiceArea.countDocuments(filter),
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

export const getAreaById = async (
  id: string,
  onlyActive: boolean,
): Promise<ServiceAreaDTO> => {
  const objectId = parseObjectId(id);
  const filter: Record<string, unknown> = { _id: objectId };
  if (onlyActive) {
    filter.isActive = true;
  }

  const doc = await ServiceArea.findOne(filter);
  if (!doc) {
    throw new AppError(404, 'Service area not found');
  }

  return toDTO(doc);
};

export const updateArea = async (
  id: string,
  payload: UpdateServiceAreaInput,
): Promise<ServiceAreaDTO> => {
  const objectId = parseObjectId(id);
  const existing = await ServiceArea.findById(objectId);
  if (!existing) {
    throw new AppError(404, 'Service area not found');
  }

  const nextName = payload.name ?? existing.name;
  const nextCity = payload.city ?? existing.city;
  const nextDistrict = payload.district ?? existing.district;
  const normalizedKey = buildNormalizedKey(nextName, nextCity, nextDistrict);

  const duplicate = await ServiceArea.findOne({
    normalizedKey,
    _id: { $ne: objectId },
  });
  if (duplicate) {
    throw new AppError(
      409,
      'This service area already exists in the specified city and district',
    );
  }

  const updateFields: Record<string, unknown> = {
    name: nextName,
    city: nextCity,
    district: nextDistrict,
    normalizedKey,
  };
  if (payload.description !== undefined) {
    updateFields.description = payload.description;
  }

  const updated = await ServiceArea.findByIdAndUpdate(
    objectId,
    { $set: updateFields },
    { new: true, runValidators: true },
  );

  if (!updated) {
    throw new AppError(404, 'Service area not found');
  }

  return toDTO(updated);
};

export const updateAreaStatus = async (
  id: string,
  isActive: boolean,
): Promise<ServiceAreaDTO> => {
  const objectId = parseObjectId(id);
  const updated = await ServiceArea.findByIdAndUpdate(
    objectId,
    { $set: { isActive } },
    { new: true },
  );

  if (!updated) {
    throw new AppError(404, 'Service area not found');
  }

  return toDTO(updated);
};

export const deleteArea = async (id: string): Promise<void> => {
  const objectId = parseObjectId(id);
  const existing = await ServiceArea.findById(objectId, { _id: 1 });
  if (!existing) {
    throw new AppError(404, 'Service area not found');
  }

  const db = mongoose.connection.db;
  if (db) {
    const collections = await db
      .listCollections({ name: /^collectionrequests$/i })
      .toArray();

    const refFilter = {
      $or: [
        { 'pickupAddress.serviceAreaId': objectId },
        { 'pickupAddress.serviceAreaId': String(objectId) },
        { serviceAreaId: objectId },
        { serviceAreaId: String(objectId) },
        { areaId: objectId },
        { areaId: String(objectId) },
      ],
    };

    for (const col of collections) {
      const used = await db
        .collection(col.name)
        .findOne(refFilter, { projection: { _id: 1 } });
      if (used) {
        throw new AppError(
          409,
          'Cannot delete service area used in existing collection requests. Deactivate it instead.',
        );
      }
    }
  }

  await ServiceArea.deleteOne({ _id: objectId });
};

import { v2 as cloudinary } from 'cloudinary';
import { env } from '../config/env.js';
import AppError from '../errors/AppError.js';

let isConfigured = false;

function ensureCloudinaryConfigured(): void {
  if (
    !env.CLOUDINARY_CLOUD_NAME ||
    !env.CLOUDINARY_API_KEY ||
    !env.CLOUDINARY_API_SECRET
  ) {
    throw new AppError(
      500,
      'Cloudinary credentials are not configured on the server',
    );
  }

  if (!isConfigured) {
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
      secure: true,
    });
    isConfigured = true;
  }
}

export interface UploadedImageResult {
  url: string;
  publicId: string;
}

export async function uploadImageBuffer(
  buffer: Buffer,
  folder = 'clean-bangla/categories',
): Promise<UploadedImageResult> {
  ensureCloudinaryConfigured();

  return new Promise<UploadedImageResult>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: 'image',
      },
      (error, result) => {
        if (error || !result?.secure_url || !result.public_id) {
          reject(
            new AppError(
              502,
              error?.message ?? 'Failed to upload image to Cloudinary',
            ),
          );
          return;
        }
        resolve({
          url: result.secure_url,
          publicId: result.public_id,
        });
      },
    );

    stream.end(buffer);
  });
}

export async function deleteCloudinaryImage(publicId: string): Promise<void> {
  if (!publicId) return;
  try {
    ensureCloudinaryConfigured();
    await cloudinary.uploader.destroy(publicId, { resource_type: 'image' });
  } catch (err) {
    console.error('Failed to clean up Cloudinary image:', err);
  }
}

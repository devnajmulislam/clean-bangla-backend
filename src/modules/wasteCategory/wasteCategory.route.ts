import { Router } from 'express';
import { authenticate, authorize } from '../../middlewares/auth.js';
import { uploadSingleImage } from '../../middlewares/upload.js';
import * as wasteCategoryController from './wasteCategory.controller.js';

const wasteCategoryRouter = Router();

// Public read endpoints (active categories only)
wasteCategoryRouter.get('/public', wasteCategoryController.listPublicCategories);
wasteCategoryRouter.get(
  '/public/:id',
  wasteCategoryController.getPublicCategoryById,
);

// Admin-only management endpoints
wasteCategoryRouter.post(
  '/upload-image',
  authenticate,
  authorize('ADMIN'),
  uploadSingleImage('image'),
  wasteCategoryController.uploadCategoryImage,
);
wasteCategoryRouter.post(
  '/',
  authenticate,
  authorize('ADMIN'),
  wasteCategoryController.createCategory,
);
wasteCategoryRouter.get(
  '/',
  authenticate,
  authorize('ADMIN'),
  wasteCategoryController.listAdminCategories,
);
wasteCategoryRouter.get(
  '/:id',
  authenticate,
  authorize('ADMIN'),
  wasteCategoryController.getAdminCategoryById,
);
wasteCategoryRouter.patch(
  '/:id',
  authenticate,
  authorize('ADMIN'),
  wasteCategoryController.updateCategory,
);
wasteCategoryRouter.patch(
  '/:id/status',
  authenticate,
  authorize('ADMIN'),
  wasteCategoryController.updateCategoryStatus,
);
wasteCategoryRouter.delete(
  '/:id',
  authenticate,
  authorize('ADMIN'),
  wasteCategoryController.deleteCategory,
);

export default wasteCategoryRouter;

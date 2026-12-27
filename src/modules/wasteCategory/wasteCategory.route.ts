import { Router } from 'express';
import {
  authenticate,
  authorize,
  rejectDemoMutations,
} from '../../middlewares/auth.js';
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
  rejectDemoMutations,
  uploadSingleImage('image'),
  wasteCategoryController.uploadCategoryImage,
);
wasteCategoryRouter.post(
  '/',
  authenticate,
  authorize('ADMIN'),
  rejectDemoMutations,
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
  rejectDemoMutations,
  wasteCategoryController.updateCategory,
);
wasteCategoryRouter.patch(
  '/:id/status',
  authenticate,
  authorize('ADMIN'),
  rejectDemoMutations,
  wasteCategoryController.updateCategoryStatus,
);
wasteCategoryRouter.delete(
  '/:id',
  authenticate,
  authorize('ADMIN'),
  rejectDemoMutations,
  wasteCategoryController.deleteCategory,
);

export default wasteCategoryRouter;

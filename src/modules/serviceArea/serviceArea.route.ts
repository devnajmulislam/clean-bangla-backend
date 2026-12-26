import { Router } from 'express';
import { authenticate, authorize } from '../../middlewares/auth.js';
import * as serviceAreaController from './serviceArea.controller.js';

const serviceAreaRouter = Router();

// Public read endpoints (active service areas only)
serviceAreaRouter.get('/public', serviceAreaController.listPublicAreas);
serviceAreaRouter.get('/public/:id', serviceAreaController.getPublicAreaById);

// Admin-only management endpoints
serviceAreaRouter.post(
  '/',
  authenticate,
  authorize('ADMIN'),
  serviceAreaController.createArea,
);
serviceAreaRouter.get(
  '/',
  authenticate,
  authorize('ADMIN'),
  serviceAreaController.listAdminAreas,
);
serviceAreaRouter.get(
  '/:id',
  authenticate,
  authorize('ADMIN'),
  serviceAreaController.getAdminAreaById,
);
serviceAreaRouter.patch(
  '/:id',
  authenticate,
  authorize('ADMIN'),
  serviceAreaController.updateArea,
);
serviceAreaRouter.patch(
  '/:id/status',
  authenticate,
  authorize('ADMIN'),
  serviceAreaController.updateAreaStatus,
);
serviceAreaRouter.delete(
  '/:id',
  authenticate,
  authorize('ADMIN'),
  serviceAreaController.deleteArea,
);

export default serviceAreaRouter;

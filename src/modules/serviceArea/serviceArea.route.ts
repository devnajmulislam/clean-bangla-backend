import { Router } from 'express';
import {
  authenticate,
  authorize,
  rejectDemoMutations,
} from '../../middlewares/auth.js';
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
  rejectDemoMutations,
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
  rejectDemoMutations,
  serviceAreaController.updateArea,
);
serviceAreaRouter.patch(
  '/:id/status',
  authenticate,
  authorize('ADMIN'),
  rejectDemoMutations,
  serviceAreaController.updateAreaStatus,
);
serviceAreaRouter.delete(
  '/:id',
  authenticate,
  authorize('ADMIN'),
  rejectDemoMutations,
  serviceAreaController.deleteArea,
);

export default serviceAreaRouter;

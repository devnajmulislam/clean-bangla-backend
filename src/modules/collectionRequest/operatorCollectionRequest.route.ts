import { Router } from 'express';
import { authenticate, authorize } from '../../middlewares/auth.js';
import { uploadSingleImage } from '../../middlewares/upload.js';
import * as operatorRequestController from './operatorCollectionRequest.controller.js';

const operatorCollectionRequestRouter = Router();

operatorCollectionRequestRouter.use(authenticate, authorize('OPERATOR'));

operatorCollectionRequestRouter.get(
  '/dashboard/stats',
  operatorRequestController.getDashboardStats,
);

operatorCollectionRequestRouter.post(
  '/requests/upload-proof',
  uploadSingleImage('image'),
  operatorRequestController.uploadCollectionProof,
);
operatorCollectionRequestRouter.get(
  '/requests',
  operatorRequestController.listAssignedRequests,
);
operatorCollectionRequestRouter.get(
  '/requests/:id',
  operatorRequestController.getAssignedRequestById,
);
operatorCollectionRequestRouter.patch(
  '/requests/:id/schedule',
  operatorRequestController.schedulePickup,
);
operatorCollectionRequestRouter.patch(
  '/requests/:id/collect',
  operatorRequestController.recordCollection,
);
operatorCollectionRequestRouter.patch(
  '/requests/:id/process',
  operatorRequestController.processRecycling,
);

export default operatorCollectionRequestRouter;

import { Router } from 'express';
import { authenticate, authorize } from '../../middlewares/auth.js';
import { uploadSingleImage } from '../../middlewares/upload.js';
import * as collectionRequestController from './collectionRequest.controller.js';

const collectionRequestRouter = Router();

collectionRequestRouter.use(authenticate, authorize('CUSTOMER'));

collectionRequestRouter.post(
  '/upload-image',
  uploadSingleImage('image'),
  collectionRequestController.uploadWasteImage,
);
collectionRequestRouter.post(
  '/',
  collectionRequestController.createCollectionRequest,
);
collectionRequestRouter.get(
  '/my-analytics',
  collectionRequestController.getMyAnalytics,
);
collectionRequestRouter.get(
  '/my-requests',
  collectionRequestController.listMyRequests,
);
collectionRequestRouter.get(
  '/my-requests/:id',
  collectionRequestController.getMyRequestById,
);
collectionRequestRouter.patch(
  '/:id/cancel',
  collectionRequestController.cancelMyRequest,
);

export default collectionRequestRouter;

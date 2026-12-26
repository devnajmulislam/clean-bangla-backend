import { Router } from 'express';
import { authenticate, authorize } from '../../middlewares/auth.js';
import * as adminController from './adminCollectionRequest.controller.js';

const adminCollectionRequestRouter = Router();

adminCollectionRequestRouter.use(authenticate, authorize('ADMIN'));

adminCollectionRequestRouter.get(
  '/analytics',
  adminController.getAdminAnalytics,
);
adminCollectionRequestRouter.get('/', adminController.listAdminRequests);
adminCollectionRequestRouter.get('/:id', adminController.getAdminRequestById);
adminCollectionRequestRouter.patch(
  '/:id/approve',
  adminController.approveRequest,
);
adminCollectionRequestRouter.patch(
  '/:id/reject',
  adminController.rejectRequest,
);
adminCollectionRequestRouter.patch(
  '/:id/assign',
  adminController.assignOperator,
);
adminCollectionRequestRouter.patch(
  '/:id/reassign',
  adminController.reassignOperator,
);

export default adminCollectionRequestRouter;

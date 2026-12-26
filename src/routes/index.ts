import { Router } from 'express';
import { env } from '../config/env.js';
import adminCollectionRequestRouter from '../modules/collectionRequest/adminCollectionRequest.route.js';
import collectionRequestRouter from '../modules/collectionRequest/collectionRequest.route.js';
import operatorCollectionRequestRouter from '../modules/collectionRequest/operatorCollectionRequest.route.js';
import aiRouter from '../modules/ai/ai.route.js';
import notificationRouter from '../modules/notification/notification.route.js';
import operatorRouter from '../modules/operator/operator.route.js';
import paymentRouter from '../modules/payment/payment.route.js';
import serviceAreaRouter from '../modules/serviceArea/serviceArea.route.js';
import userRouter from '../modules/user/user.route.js';
import wasteCategoryRouter from '../modules/wasteCategory/wasteCategory.route.js';
import authTestRouter from './authTest.route.js';

const router = Router();

router.get('/health', (_req, res) => {
  res.status(200).json({
    success: true,
    message: 'API v1 is running',
  });
});

router.use('/users', userRouter);
router.use('/operators', operatorRouter);
router.use('/waste-categories', wasteCategoryRouter);
router.use('/service-areas', serviceAreaRouter);
router.use('/collection-requests', collectionRequestRouter);
router.use('/admin/collection-requests', adminCollectionRequestRouter);
router.use('/operator', operatorCollectionRequestRouter);
router.use('/payments', paymentRouter);
router.use('/notifications', notificationRouter);
router.use('/ai', aiRouter);

if (env.NODE_ENV !== 'production') {
  router.use('/auth-test', authTestRouter);
}

export default router;

import { Router } from 'express';
import { authenticate, authorize } from '../../middlewares/auth.js';
import * as paymentController from './payment.controller.js';

const paymentRouter = Router();

// Customer-authenticated payment routes
paymentRouter.post(
  '/initiate',
  authenticate,
  authorize('CUSTOMER'),
  paymentController.initiatePayment,
);
paymentRouter.get(
  '/my-payments',
  authenticate,
  authorize('CUSTOMER'),
  paymentController.listMyPayments,
);
paymentRouter.get(
  '/my-payments/:transactionId',
  authenticate,
  authorize('CUSTOMER'),
  paymentController.getMyPaymentByTransactionId,
);

// SSLCOMMERZ server callbacks & IPN (verified server-to-server via Order Validation API)
paymentRouter.post(
  '/sslcommerz/success',
  paymentController.handleSslCommerzSuccess,
);
paymentRouter.post('/sslcommerz/fail', paymentController.handleSslCommerzFail);
paymentRouter.post(
  '/sslcommerz/cancel',
  paymentController.handleSslCommerzCancel,
);
paymentRouter.post('/sslcommerz/ipn', paymentController.handleSslCommerzIpn);

export default paymentRouter;

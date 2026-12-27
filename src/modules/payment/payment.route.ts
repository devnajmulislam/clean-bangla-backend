import { Router } from 'express';
import { authenticate, authorize } from '../../middlewares/auth.js';
import { createRateLimiter } from '../../middlewares/rateLimit.js';
import * as paymentController from './payment.controller.js';

const paymentRouter = Router();

const callbackRateLimit = createRateLimiter({
  windowMs: 60_000,
  max: 60,
  message: 'Too many payment callback requests. Please try again shortly.',
});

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

// SSLCOMMERZ server callbacks & IPN (verified server-to-server via Order Validation / Transaction Query API)
paymentRouter.post(
  '/sslcommerz/success',
  callbackRateLimit,
  paymentController.handleSslCommerzSuccess,
);
paymentRouter.post(
  '/sslcommerz/fail',
  callbackRateLimit,
  paymentController.handleSslCommerzFail,
);
paymentRouter.post(
  '/sslcommerz/cancel',
  callbackRateLimit,
  paymentController.handleSslCommerzCancel,
);
paymentRouter.post(
  '/sslcommerz/ipn',
  callbackRateLimit,
  paymentController.handleSslCommerzIpn,
);

export default paymentRouter;

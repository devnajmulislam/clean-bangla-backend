import { Router } from 'express';
import { authenticate, authorize } from '../middlewares/auth.js';
import sendResponse from '../utils/sendResponse.js';

const authTestRouter = Router();

authTestRouter.get('/public', (_req, res) => {
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Public auth-test route accessible',
  });
});

authTestRouter.get('/me', authenticate, (req, res) => {
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Authenticated user verified',
    data: req.user,
  });
});

authTestRouter.get(
  '/customer',
  authenticate,
  authorize('CUSTOMER'),
  (req, res) => {
    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Customer access granted',
      data: req.user,
    });
  },
);

authTestRouter.get(
  '/operator',
  authenticate,
  authorize('OPERATOR'),
  (req, res) => {
    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Operator access granted',
      data: req.user,
    });
  },
);

authTestRouter.get('/admin', authenticate, authorize('ADMIN'), (req, res) => {
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Admin access granted',
    data: req.user,
  });
});

export default authTestRouter;

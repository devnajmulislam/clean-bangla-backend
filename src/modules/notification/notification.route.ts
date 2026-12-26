import { Router } from 'express';
import { authenticate, authorize } from '../../middlewares/auth.js';
import * as notificationController from './notification.controller.js';

const notificationRouter = Router();

notificationRouter.use(
  authenticate,
  authorize('CUSTOMER', 'OPERATOR', 'ADMIN'),
);

notificationRouter.get('/', notificationController.listMyNotifications);
notificationRouter.get('/unread-count', notificationController.getUnreadCount);
notificationRouter.patch('/read-all', notificationController.markAllAsRead);
notificationRouter.patch('/:id/read', notificationController.markAsRead);

export default notificationRouter;

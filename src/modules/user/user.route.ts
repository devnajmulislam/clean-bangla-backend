import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.js';
import { uploadSingleImage } from '../../middlewares/upload.js';
import * as userController from './user.controller.js';

const userRouter = Router();

userRouter.get('/me', authenticate, userController.getMyProfile);
userRouter.patch('/me', authenticate, userController.updateMyProfile);
userRouter.patch(
  '/me/avatar',
  authenticate,
  uploadSingleImage('image'),
  userController.uploadMyAvatar,
);

export default userRouter;

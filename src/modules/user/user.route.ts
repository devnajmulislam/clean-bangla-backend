import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.js';
import * as userController from './user.controller.js';

const userRouter = Router();

userRouter.get('/me', authenticate, userController.getMyProfile);
userRouter.patch('/me', authenticate, userController.updateMyProfile);

export default userRouter;

import { Router } from 'express';
import {
  authenticate,
  authorize,
  rejectDemoMutations,
} from '../../middlewares/auth.js';
import * as operatorController from './operator.controller.js';

const operatorRouter = Router();

operatorRouter.use(authenticate, authorize('ADMIN'));

operatorRouter.post('/', rejectDemoMutations, operatorController.createOperator);
operatorRouter.get('/', operatorController.listOperators);
operatorRouter.get('/:id/details', operatorController.getOperatorDetails);
operatorRouter.get('/:id', operatorController.getOperatorById);
operatorRouter.patch('/:id', rejectDemoMutations, operatorController.updateOperator);
operatorRouter.patch(
  '/:id/status',
  rejectDemoMutations,
  operatorController.updateOperatorStatus,
);
operatorRouter.delete(
  '/:id',
  rejectDemoMutations,
  operatorController.deleteOperator,
);

export default operatorRouter;

import { Router } from 'express';
import { authenticate, authorize } from '../../middlewares/auth.js';
import * as operatorController from './operator.controller.js';

const operatorRouter = Router();

operatorRouter.use(authenticate, authorize('ADMIN'));

operatorRouter.post('/', operatorController.createOperator);
operatorRouter.get('/', operatorController.listOperators);
operatorRouter.get('/:id/details', operatorController.getOperatorDetails);
operatorRouter.get('/:id', operatorController.getOperatorById);
operatorRouter.patch('/:id', operatorController.updateOperator);
operatorRouter.patch('/:id/status', operatorController.updateOperatorStatus);
operatorRouter.delete('/:id', operatorController.deleteOperator);

export default operatorRouter;

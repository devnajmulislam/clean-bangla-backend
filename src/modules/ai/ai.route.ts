import { Router } from 'express';
import { aiRateLimit, chatWithAssistant } from './ai.controller.js';

const aiRouter = Router();

aiRouter.post('/chat', aiRateLimit, chatWithAssistant);

export default aiRouter;

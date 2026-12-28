import express from 'express';
import cors from 'cors';
import { env } from './config/env.js';
import router from './routes/index.js';
import notFound from './middlewares/notFound.js';
import globalErrorHandler from './middlewares/globalErrorHandler.js';

const app = express();

// Using Bearer JWTs in Authorization header rather than cross-origin cookies,
// so credentials stays false.
app.use(
  cors({
    origin: env.FRONTEND_URL,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
    optionsSuccessStatus: 204,
    credentials: false,
  }),
);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get('/', (_req, res) => {
  res.status(200).json({
    success: true,
    message: 'Express TypeScript API is running',
  });
});

app.use('/api/v1', router);

app.use(notFound);
app.use(globalErrorHandler);

export default app;
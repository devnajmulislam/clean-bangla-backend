import type { IncomingMessage, ServerResponse } from 'node:http';
import app from '../src/app.js';
import connectDB from '../src/config/db.js';

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  try {
    await connectDB();
    app(req, res);
  } catch {
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          success: false,
          message: 'Database connection unavailable',
        }),
      );
    }
  }
}

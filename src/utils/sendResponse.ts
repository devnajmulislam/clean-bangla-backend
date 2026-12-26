import type { Response } from 'express';

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ApiResponse<T> {
  success: boolean;
  statusCode: number;
  message: string;
  meta?: PaginationMeta;
  data?: T;
}

/**
 * Sends a standardized JSON API response.
 */
const sendResponse = <T>(res: Response, payload: ApiResponse<T>): void => {
  const responseBody: {
    success: boolean;
    message: string;
    meta?: PaginationMeta;
    data?: T;
  } = {
    success: payload.success,
    message: payload.message,
  };

  if (payload.meta !== undefined) {
    responseBody.meta = payload.meta;
  }

  if (payload.data !== undefined) {
    responseBody.data = payload.data;
  }

  res.status(payload.statusCode).json(responseBody);
};

export default sendResponse;

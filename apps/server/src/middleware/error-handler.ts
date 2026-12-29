import type { ErrorRequestHandler } from 'express';

export const errorHandler: ErrorRequestHandler = (error, _request, response, next) => {
  void next;
  const status = 'status' in error && typeof error.status === 'number' ? error.status : 500;
  response.status(status).json({
    error: status >= 500 ? 'Internal server error' : error.message,
  });
};

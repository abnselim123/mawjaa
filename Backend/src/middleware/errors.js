export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function notFoundHandler(req, res, _next) {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: 'The requested resource was not found',
      details: { path: req.originalUrl },
    },
  });
}

export function errorHandler(error, req, res, _next) {
  const status = error.status || error.statusCode || 500;
  const code = error.code || (status === 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR');

  req.log?.error({ code: error.code || null, status, requestId: req.id || null }, 'Request failed');

  res.status(status).json({
    error: {
      code,
      message: status === 500 ? 'An internal server error occurred' : error.message,
      ...(error.details ? { details: error.details } : {}),
    },
  });
}

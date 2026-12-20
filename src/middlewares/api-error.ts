import { ErrorRequestHandler, NextFunction, Request, Response } from "express";
import { QueryFailedError } from "typeorm";

export class ApiError extends Error {
  constructor(public readonly status: 400 | 404 | 409, message: string) {
    super(message);
    Object.setPrototypeOf(this, ApiError.prototype);
  }
}

// Express 4 does not forward rejected promises automatically.
export const asyncRoute = (handler: (req: Request, res: Response, next: NextFunction) => unknown) =>
  (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve().then(() => handler(req, res, next)).catch(next);
  };

export const apiErrorHandler: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error);
  res.setHeader("Cache-Control", "no-store");

  if (error instanceof ApiError) {
    return res.status(error.status).json({ message: error.message });
  }

  if (error instanceof QueryFailedError) {
    const code = error.driverError?.code;
    if (code === "ER_DUP_ENTRY" || code === "ER_ROW_IS_REFERENCED_2") {
      return res.status(409).json({ message: "Conflicting data" });
    }
  }

  // Never include raw parser errors, request bodies, raw URLs, or database errors.
  switch (error?.type) {
    case "entity.parse.failed":
      return res.status(400).json({ message: "Malformed request body" });
    case "entity.too.large":
    case "parameters.too.many":
      return res.status(413).json({ message: "Request body too large" });
    case "encoding.unsupported":
    case "charset.unsupported":
      return res.status(415).json({ message: "Unsupported request encoding" });
    case "request.aborted":
    case "request.size.invalid":
      return res.status(400).json({ message: "Invalid request body" });
  }
  if (error instanceof URIError) {
    return res.status(400).json({ message: "Invalid request URL" });
  }
  console.error("[api] Unexpected request failure", req.method, req.route?.path || "(routing)");
  return res.status(500).json({ message: "Internal server error" });
};

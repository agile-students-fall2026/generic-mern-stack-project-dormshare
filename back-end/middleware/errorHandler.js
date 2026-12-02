import mongoose from "mongoose";
import { HttpError } from "../errors.js";

const unavailableErrors = [
  mongoose.Error.MongooseServerSelectionError,
  mongoose.mongo.MongoNetworkError,
  mongoose.mongo.MongoServerSelectionError,
  mongoose.mongo.MongoNotConnectedError,
  mongoose.mongo.MongoServerClosedError,
  mongoose.mongo.MongoTopologyClosedError,
  mongoose.mongo.MongoOperationTimeoutError,
];

export function errorHandler(error, _request, response, next) {
  if (response.headersSent) return next(error);

  if (error instanceof HttpError) {
    if (error.retryAfter) response.set("Retry-After", String(error.retryAfter));
    return response.status(error.status).json({
      error: error.message,
      ...(error.errors ? { errors: error.errors } : {}),
    });
  }

  let status = 500;
  let message = "An unexpected error occurred.";

  if (error.type === "entity.parse.failed") {
    status = 400;
    message = "Invalid JSON.";
  } else if (error.type === "entity.too.large") {
    status = 413;
    message = "Request body too large.";
  } else if (error.type === "charset.unsupported" || error.type === "encoding.unsupported") {
    status = 415;
    message = "Unsupported request encoding.";
  } else if (error.code === "DATABASE_UNAVAILABLE" ||
      unavailableErrors.some((ErrorType) => error instanceof ErrorType)) {
    status = 503;
    message = "Database is temporarily unavailable.";
  } else if (error.code === 11000) {
    status = 409;
    message = "A conflicting record already exists.";
  } else if (error instanceof mongoose.Error.ValidationError || error instanceof mongoose.Error.CastError) {
    status = 400;
    message = "Invalid request data.";
  } else if (error instanceof mongoose.Error.DocumentNotFoundError) {
    status = 404;
    message = "Record not found.";
  } else if (error instanceof mongoose.Error.VersionError) {
    status = 409;
    message = "Record changed. Reload and try again.";
  } else if (error.status === 502) {
    status = 502;
    message = "Could not load mock data.";
  } else if (error.status === 503) {
    status = 503;
    message = "Mock data is not configured.";
  }

  response.status(status).json({ error: message });
}

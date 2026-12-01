// Only construct these errors with public, developer-written messages.
// Raw database/provider errors belong in the shared error handler instead.
export class HttpError extends Error {
  constructor(status, message, { errors, retryAfter } = {}) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    if (errors) this.errors = errors;
    if (Number.isSafeInteger(retryAfter) && retryAfter > 0) this.retryAfter = retryAfter;
  }
}

export function requireRecord(record, message = "Record not found.") {
  if (record == null) throw new HttpError(404, message);
  return record;
}

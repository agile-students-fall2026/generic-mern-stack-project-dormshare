import { body, checkExact, matchedData, param, validationResult } from "express-validator";
import { HttpError } from "../errors.js";

export const isPositiveId = (value) => Number.isSafeInteger(value) && value > 0;

// JSON IDs must be numbers: do not coerce strings, arrays, booleans or objects.
export function bodyId(field) {
  return body(field).custom(isPositiveId).withMessage("Must be a positive safe integer.");
}

// URL parameters arrive as strings; convert only after validating the full value.
export function paramId(field = "id") {
  return param(field).custom((value) =>
    typeof value === "string" && /^[1-9]\d*$/.test(value) && isPositiveId(Number(value)),
  ).withMessage("Must be a positive safe integer.").bail().toInt();
}

export function isCalendarDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function calendarDate(field) {
  return body(field).custom(isCalendarDate).withMessage("Must be a valid YYYY-MM-DD date.");
}

// Pass body()/param()/query() chains. Route owners supply static .withMessage()
// text and domain rules. Never use a database error's message as validation text.
export function validateRequest(chains, { message = "Invalid request.", exactBody = false } = {}) {
  return [
    ...(exactBody ? [(request, _response, next) => {
      if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) {
        return next(new HttpError(400, message, { errors: { _body: "Send a JSON object." } }));
      }
      next();
    }] : []),
    ...chains,
    ...(exactBody ? [checkExact(undefined, { locations: ["body"] })] : []),
    (request, _response, next) => {
      const result = validationResult(request);
      if (!result.isEmpty()) {
        const errors = Object.create(null);
        for (const failure of result.array({ onlyFirstError: true })) {
          // Unknown field names and rejected values can contain private data.
          const field = failure.type === "field" ? failure.path : "_body";
          if (!Object.hasOwn(errors, field)) {
            errors[field] = failure.type === "field" && typeof failure.msg === "string"
              ? failure.msg : "Unexpected or invalid request fields.";
          }
        }
        return next(new HttpError(400, message, { errors }));
      }
      request.validated = Object.fromEntries(["body", "params", "query"].map((location) => [
        location, matchedData(request, { locations: [location] }),
      ]));
      next();
    },
  ];
}

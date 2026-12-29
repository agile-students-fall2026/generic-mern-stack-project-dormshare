import isEmail from "validator/lib/isEmail.js";

// Account, verification and recovery admission share one email policy.
export const validEmail = (value) => typeof value === "string" && isEmail(value);

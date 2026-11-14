import { ZodError } from "zod";

export class AppError extends Error {
  constructor(
    message: string,
    public readonly status = 500,
  ) {
    super(message);
    this.name = "AppError";
  }
}

/**
 * JSON error body in the PRD shape: { statusCode, success: false, message, stack }.
 * `error` mirrors `message` for clients written against the earlier shape.
 * The stack is never sent, so production and development behave the same.
 */
export function errorJson(status: number, message: string, extra: Record<string, unknown> = {}): Response {
  return Response.json({ statusCode: status, success: false, message, error: message, stack: "", ...extra }, { status });
}

export function errorResponse(error: unknown): Response {
  if (error instanceof AppError) return errorJson(error.status, error.message);
  if (error instanceof ZodError) return errorJson(400, "Invalid request", { details: error.issues });
  // request.json() on a malformed body.
  if (error instanceof SyntaxError) return errorJson(400, "The request body is not valid JSON");
  return errorJson(500, "Unexpected server error");
}

export function requireEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new AppError(`${name} is not configured on the server`, 503);
  }
  return value;
}

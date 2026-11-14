import { AppError } from "@/lib/server/errors";

export type HttpResponseType = "json" | "text" | "base64";
/** What an HTTP node does with a non-2xx response: stop the run, or pass the error on as output. */
export type HttpErrorMode = "fail" | "continue";

const MAX_ERROR_BODY = 4000;

function readBody(text: string): unknown {
  try { return JSON.parse(text); } catch { return text.length > MAX_ERROR_BODY ? text.slice(0, MAX_ERROR_BODY) : text; }
}

/**
 * Turns an HTTP response into the node's output. A 2xx JSON body becomes compact JSON, other text stays text.
 * An error response fails the run, unless the node asks to continue: then the output is
 * {"error": "HTTP <status>", "status", "body"} so a Condition can branch on it.
 */
export function formatHttpResponse(
  response: { status: number; ok: boolean; bytes: Buffer },
  options: { responseType?: HttpResponseType; errorResponses?: HttpErrorMode },
): string {
  if (!response.ok) {
    if (options.errorResponses !== "continue") throw new AppError(`HTTP node returned ${response.status}`, 502);
    return JSON.stringify({ error: `HTTP ${response.status}`, status: response.status, body: readBody(response.bytes.toString("utf8")) });
  }
  if (options.responseType === "base64") return response.bytes.toString("base64");
  const text = response.bytes.toString("utf8");
  if (options.responseType === "text") return text;
  // JSON is the default; a body that is not JSON is returned as text so it stays usable.
  try { return JSON.stringify(JSON.parse(text)); } catch { return text; }
}

export function nextCheckoutAttemptId(current: string, responseBody: unknown, createId: () => string): string {
  const closed = typeof responseBody === "object" && responseBody !== null &&
    "attempt_closed" in responseBody && responseBody.attempt_closed === true;
  return closed ? createId() : current;
}

/** Mensaje del servidor cuando otro cliente se quedó con el stock; null para cualquier otra respuesta. */
export function stockUnavailableMessage(responseBody: unknown): string | null {
  if (typeof responseBody !== "object" || responseBody === null) return null;
  const body = responseBody as Record<string, unknown>;
  if (body.code !== "stock_unavailable" || typeof body.error !== "string") return null;
  const message = body.error.trim();
  return message && message.length <= 300 ? message : null;
}

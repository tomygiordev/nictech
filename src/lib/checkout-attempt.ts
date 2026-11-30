export function nextCheckoutAttemptId(current: string, responseBody: unknown, createId: () => string): string {
  const closed = typeof responseBody === "object" && responseBody !== null &&
    "attempt_closed" in responseBody && responseBody.attempt_closed === true;
  return closed ? createId() : current;
}

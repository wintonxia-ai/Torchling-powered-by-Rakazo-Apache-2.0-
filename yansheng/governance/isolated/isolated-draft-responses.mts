import assert from "node:assert/strict";

export function record(value: unknown): Record<string, unknown> {
  assert.ok(value !== null && typeof value === "object" && !Array.isArray(value));
  return value as Record<string, unknown>;
}

export function records(value: unknown) {
  assert.ok(Array.isArray(value));
  return value.map(record);
}

export function field(value: unknown, key: string) {
  const result = record(value)[key];
  assert.ok(typeof result === "string");
  return result;
}

export async function trace(response: Response) {
  return field(await response.json(), "traceId");
}

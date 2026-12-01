// SPDX-License-Identifier: AGPL-3.0-only
// Parse realtime frames defensively. IDs in events become property names in the store
// (messages[id], channels[id], ...), so every `id` / `…Id` field must be a plain identifier.
// A frame with anything else (for example "__proto__") is rejected as a whole.

const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const ID_KEY = /^(id|[A-Za-z]+Id)$/;
/** Names that are dangerous as property keys on plain objects. */
const RESERVED = new Set(Object.getOwnPropertyNames(Object.prototype));

export function isSafeId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_ID.test(value) && !RESERVED.has(value);
}

export class UnsafeFrameError extends Error {}

export function parseFrame<T>(text: string): T {
  return JSON.parse(text, (key, value: unknown) => {
    if (ID_KEY.test(key) && value !== null && !isSafeId(value))
      throw new UnsafeFrameError(`Rejected realtime frame: invalid ${key}`);
    return value;
  }) as T;
}

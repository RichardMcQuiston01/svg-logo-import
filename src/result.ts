/** Outcome of an operation that can fail: the caller checks `ok` before using `value`. */
export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

/** Wraps a successful value. */
export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

/** Wraps a descriptive error message. */
export function err<T = never>(error: string): Result<T> {
  return { ok: false, error };
}

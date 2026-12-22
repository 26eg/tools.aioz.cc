// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

declare module 'node:test' {
  export function describe(name: string, fn: () => void | Promise<void>): void;
  export function it(name: string, fn: () => void | Promise<void>): void;
}

declare module 'node:assert/strict' {
  interface AssertStatic {
    (value: unknown, message?: string | Error): asserts value;
    equal<T>(actual: unknown, expected: T, message?: string | Error): asserts actual is T;
    notEqual(actual: unknown, expected: unknown, message?: string | Error): void;
    deepEqual<T>(actual: unknown, expected: T, message?: string | Error): asserts actual is T;
    ok(value: unknown, message?: string | Error): asserts value;
    throws(fn: () => unknown, error?: unknown, message?: string | Error): void;
    rejects(fn: Promise<unknown> | (() => Promise<unknown>), error?: unknown, message?: string | Error): Promise<void>;
    match(value: string, regExp: RegExp, message?: string | Error): void;
  }
  const assert: AssertStatic;
  export default assert;
}

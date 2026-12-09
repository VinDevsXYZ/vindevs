// Minimal ambient declaration for Bun's test runner module.
//
// The project runs tests with `bun test` (which provides `bun:test` at runtime),
// but it does not depend on the full `@types/bun` package, pulling that in would
// add Bun's global typings across the whole 210k-LOC typecheck and risk clashing
// with @types/node globals. This declares only the surface the test files use so
// `tsc --noEmit` can typecheck them without that blast radius.

declare module "bun:test" {
    type TestFn = () => void | Promise<void>;
    type HookFn = () => void | Promise<void>;

    export const describe: (name: string, fn: () => void) => void;
    export const it: (name: string, fn: TestFn) => void;
    export const test: (name: string, fn: TestFn) => void;

    export const beforeAll: (fn: HookFn) => void;
    export const afterAll: (fn: HookFn) => void;
    export const beforeEach: (fn: HookFn) => void;
    export const afterEach: (fn: HookFn) => void;

    export const mock: {
        module(
            specifier: string,
            factory: () => Record<string, unknown>
        ): void;
    };

    export interface Expectation {
        toBe(expected: unknown): void;
        toEqual(expected: unknown): void;
        toStrictEqual(expected: unknown): void;
        toThrow(expected?: string | RegExp | Error): void;
        toContain(expected: unknown): void;
        toBeTruthy(): void;
        toBeFalsy(): void;
        toBeNull(): void;
        toBeUndefined(): void;
        toBeDefined(): void;
        toHaveLength(length: number): void;
        readonly not: Expectation;
        readonly resolves: Expectation;
        readonly rejects: Expectation;
    }

    export const expect: (actual?: unknown) => Expectation;
}

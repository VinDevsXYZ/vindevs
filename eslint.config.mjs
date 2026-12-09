// Flat ESLint config for the VinDevs / AstralBot SaaS monorepo.
//
// Philosophy: this is a ~210k-LOC codebase that grew without a linter, so a
// strict ruleset would emit thousands of pre-existing warnings and be ignored.
// Instead we gate CI on a small set of high-signal, likely-bug rules as ERRORS,
// and keep stylistic / debt rules (explicit-any, console, unused vars) as
// WARNINGS so they can be burned down incrementally without blocking work.
//
// Run `bun run lint` for the full report, `bun run lint:ci` to fail only on errors.

import js from "@eslint/js";
import tseslint from "typescript-eslint";
import prettier from "eslint-config-prettier";

export default tseslint.config(
    {
        ignores: [
            "**/node_modules/**",
            "**/dist/**",
            "**/.next/**",
            "**/next-env.d.ts",
            ".claude/**",
            ".agents/**",
            ".codex/**",
            "output/**",
            "generated/**",
            "prisma/generated/**",
            "dist/**",
            "leaflet-2.0.0-alpha.1/**",
            "packages/vindb/dist/**",
            "go/**",
            "public/**",
            "data/**",
            "example.ts",
            "**/*.js",
            "**/*.mjs",
            "**/*.cjs",
        ],
    },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        files: ["**/*.ts", "**/*.tsx"],
        rules: {
            // --- High-signal, likely-bug rules: keep as errors ---
            "no-debugger": "error",
            "no-duplicate-case": "error",
            "no-unsafe-finally": "error",
            "no-unreachable": "error",
            "no-constant-condition": ["error", { checkLoops: false }],
            "@typescript-eslint/no-misused-new": "error",
            "@typescript-eslint/no-non-null-asserted-optional-chain": "error",
            "@typescript-eslint/no-duplicate-enum-values": "error",

            // --- Existing tech debt: warn now, ratchet to error later ---
            "@typescript-eslint/no-explicit-any": "warn",
            "@typescript-eslint/no-unused-vars": [
                "warn",
                { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
            ],
            "@typescript-eslint/no-empty-object-type": "warn",
            "@typescript-eslint/ban-ts-comment": "warn",
            "no-empty": ["warn", { allowEmptyCatch: true }],

            // Stylistic rules the recommended presets ship as errors. They are
            // real cleanups but pre-existing across the codebase, so keep them as
            // warnings (visible via `bun run lint`, non-blocking in `lint:ci`)
            // and ratchet to error once burned down. Many are `--fix`-able.
            "prefer-const": "warn",
            "no-useless-escape": "warn",
            "no-useless-catch": "warn",
            "@typescript-eslint/no-wrapper-object-types": "warn",

            // --- Intentionally relaxed for this codebase ---
            "no-control-regex": "off",
            "@typescript-eslint/no-this-alias": "off",
        },
    },
    prettier,
);

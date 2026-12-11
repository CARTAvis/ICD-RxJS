import { defineConfig } from '@rslint/core';

// Rslint runs typescript-eslint's rules on TypeScript 7's compiler, which typescript-eslint itself
// does not support. The rules below find defects, not style: each one catches a test that checks
// less than it seems to.
export default defineConfig([
    { ignores: ['node_modules/**', 'protobuf/**', 'docs/**'] },
    // Declare the plugins in an entry of their own, without `files`: Rslint silently drops the
    // rules of a plugin declared in an entry that has `files`.
    { plugins: ['@typescript-eslint', 'jest', 'rstest'] },
    {
        files: ['src/**/*.ts'],
        languageOptions: { parserOptions: { project: './tsconfig.json' } },
        rules: {
            // A promise that is neither awaited nor handled: its failure never reaches the test.
            '@typescript-eslint/no-floating-promises': 'error',
            // An await on a value that is not a promise, such as a request that only sends: it
            // reads as waiting for the backend, but waits for nothing.
            '@typescript-eslint/await-thenable': 'error',
            'no-duplicate-case': 'error',
            // Tests and blocks of the same title cannot be told apart in the logs.
            'rstest/no-identical-title': 'error',
            'rstest/no-standalone-expect': 'error',
            'rstest/no-focused-tests': 'error',
            'jest/no-done-callback': 'error',
            'rstest/valid-expect': 'error',
        },
    },
]);

import { relative, resolve } from 'node:path';
import { defineConfig, type Reporter } from '@rstest/core';

const fromRoot = (path: string) => resolve(import.meta.dirname, path);

// Prints each file's results as Jest did -- "PASS <file>", then "✓ <test> (<ms> ms)" -- with exact
// times, which scripts/parse_perf_log.sh reads. Rstest's own reporters round long times (2m, 1.5s).
const timingReporter: Reporter = {
    onTestFileResult(file) {
        const lines = [`${file.status === 'fail' ? 'FAIL' : 'PASS'} ${relative(import.meta.dirname, file.testPath)}`];
        for (const test of file.results) {
            const mark = { pass: '✓', fail: '✕', skip: '○', todo: '✎' }[test.status];
            const time = test.duration === undefined ? '' : ` (${Math.round(test.duration)} ms)`;
            lines.push(`    ${mark} ${test.name}${time}`);
        }
        // Start on a new line: the dot reporter does not end its line of dots.
        process.stdout.write('\n' + lines.join('\n') + '\n');
    },
};

export default defineConfig({
    globals: true,
    testEnvironment: 'node',
    include: ['src/test/**/*.test.ts', 'src/performance/**/*.test.ts'],
    // The tests share one backend and must not run at the same time.
    pool: { maxWorkers: 1 },
    // Keep Jest's defaults: tests that need longer pass their own timeout.
    testTimeout: 5000,
    hookTimeout: 5000,
    // Exit soon after the run even if a WebSocket is still open, as Jest's --forceExit did.
    teardownTimeout: 1000,
    // ICD_TIMING_REPORT=1 prints the timing lines that the performance scripts read, with dots
    // instead of the verbose list, whose own lines also carry the test names.
    reporters: process.env.ICD_TIMING_REPORT ? ['dot', timingReporter] : ['verbose'],
    source: {
        // MessageController uses MobX's legacy decorators, as tsconfig.json's experimentalDecorators says.
        decorators: { version: 'legacy' },
    },
    resolve: {
        alias: {
            'carta-protobuf': fromRoot('protobuf/build'),
        },
    },
    output: {
        // The generated messages import protobufjs/minimal, a CommonJS module whose exports Node's ES
        // module loader cannot see. Bundling it lets Rspack handle the interop, as Babel did under Jest.
        bundleDependencies: ['protobufjs'],
    },
});

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';

function workflow(name) {
    return parse(readFileSync(`.github/workflows/${name}.yml`, 'utf8'));
}

function plan(selection, output) {
    writeFileSync(output, '');
    execFileSync('bash', ['.github/scripts/plan_icd_run.sh'], {
        encoding: 'utf8',
        env: {
            ...process.env,
            STAGES: 'all',
            PLATFORMS: selection,
            GITHUB_OUTPUT: output,
            GITHUB_STEP_SUMMARY: '',
        },
    });
}

for (const name of ['icd_run', 'icd_platform']) {
    const input = workflow(name).on.workflow_call.inputs.icd_rxjs_ref;
    assert.equal(input.default, '', `${name} should default to the current or default repository branch`);
}
console.log('Verified ICD-RxJS ref defaults for reusable workflows');

const stages = readdirSync('ICD_test_stages')
    .filter((file) => file.endsWith('.tests'))
    .map((file) => file.slice(0, -'.tests'.length))
    .sort();

const singleStage = workflow('single_stage_icd_tests').on.workflow_dispatch.inputs.stage;
assert.equal(singleStage.type, 'choice');
assert.deepEqual([...singleStage.options].sort(), stages, 'Single Stage options must match ICD_test_stages');
console.log(`Verified Single Stage options for ${stages.length} stages`);

for (const name of ['all_stages_icd_tests', 'icd_tests', 'single_stage_icd_tests']) {
    const dispatch = workflow(name);
    const input = dispatch.on.workflow_dispatch.inputs.platforms;
    assert.equal(input.type ?? 'string', 'string', `${name} must accept a list of platforms`);
    assert.equal(input.default, 'all', `${name} should default to all platforms`);
    assert.equal(
        dispatch.jobs.icd.with.platforms,
        '${{ inputs.platforms }}',
        `${name} must forward platform selection`
    );
}

const platforms = JSON.parse(readFileSync('.github/icd_platforms.json', 'utf8'));
const subset = [platforms[0], platforms.at(-1)];
const subsetNames = subset.map((platform) => platform.os_version);
const selections = [
    ['all', platforms],
    ...platforms.map((platform) => [platform.os_version, [platform]]),
    [subsetNames.join(' '), subset],
    [subsetNames.join(','), subset],
];

const directory = mkdtempSync(join(tmpdir(), 'icd-plan-'));
try {
    const output = join(directory, 'output');
    for (const [selection, expected] of selections) {
        plan(selection, output);
        const [plannedStages, plannedPlatforms] = readFileSync(output, 'utf8').trimEnd().split('\n');
        assert.deepEqual(JSON.parse(plannedStages.slice('stages='.length)), stages, `Stages for ${selection}`);
        assert.deepEqual(
            JSON.parse(plannedPlatforms.slice('platforms='.length)),
            expected,
            `Platforms for ${selection}`
        );
    }
    assert.throws(() => plan('macos-15', output), {
        status: 1,
        stdout: /::error::Unknown platform 'macos-15'\./,
    });
} finally {
    rmSync(directory, { recursive: true, force: true });
}
console.log(`Verified platform input on all three dispatch forms, ${selections.length} valid selections, and one invalid selection`);

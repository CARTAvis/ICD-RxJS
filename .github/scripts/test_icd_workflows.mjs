import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';

function workflow(name) {
    return parse(readFileSync(`.github/workflows/${name}.yml`, 'utf8'));
}

function plan(selection, output, plannedStages = 'all') {
    writeFileSync(output, '');
    execFileSync('bash', ['.github/scripts/plan_icd_run.sh'], {
        encoding: 'utf8',
        env: {
            ...process.env,
            STAGES: plannedStages,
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

for (const name of ['icd_run', 'icd_platform']) {
    const checkouts = Object.values(workflow(name).jobs)
        .flatMap((job) => job.steps ?? [])
        .filter((step) => step.uses?.startsWith('actions/checkout@'))
        .filter((step) => step.with?.repository !== 'CARTAvis/carta-backend');
    assert.ok(checkouts.length > 0, `${name} must check out ICD-RxJS at least once`);
    for (const { with: options } of checkouts) {
        assert.equal(options?.repository, 'CARTAvis/ICD-RxJS', `${name} must check out ICD-RxJS`);
        assert.equal(options?.ref, '${{ inputs.icd_rxjs_ref }}', `${name} must use icd_rxjs_ref`);
    }
}
console.log('Verified every ICD-RxJS checkout uses icd_rxjs_ref');

const stages = readdirSync('ICD_test_stages')
    .filter((file) => file.endsWith('.tests'))
    .map((file) => file.slice(0, -'.tests'.length))
    .sort();

const singleStage = workflow('single_stage_icd_tests').on.workflow_dispatch.inputs.stage;
assert.equal(singleStage.type, 'choice');
assert.deepEqual([...singleStage.options].sort(), stages, 'Single Stage options must match ICD_test_stages');
console.log(`Verified Single Stage options for ${stages.length} stages`);

const verifiedStages = execFileSync('bash', ['scientific_reference/verify_stage_references.sh', '--stages'], {
    encoding: 'utf8',
})
    .trim()
    .split('\n')
    .filter(Boolean);
const icdTests = workflow('icd_tests');
const sciRefCheckbox = icdTests.on.workflow_dispatch.inputs.scientific_reference_icd_tests;
assert.ok(sciRefCheckbox, 'icd_tests.yml must have scientific_reference_icd_tests');
const sciRefMatch = icdTests.jobs.icd.with.stages.match(/inputs\.scientific_reference_icd_tests && '([^']+)'/);
assert.ok(sciRefMatch, 'icd_tests.yml must map scientific_reference_icd_tests to stages');
assert.deepEqual(
    sciRefMatch[1].split(/\s+/).sort(),
    [...verifiedStages].sort(),
    'icd_tests.yml scientific_reference_icd_tests stages must match verify_stage_references.sh --stages'
);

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
const subset = [platforms[0], platforms.at(-1), platforms.at(-2)];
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
        const [plannedStages, plannedPlatforms, referencePlatform] = readFileSync(output, 'utf8').trimEnd().split('\n');
        const firstLinux = expected.find((platform) => platform.os === 'linux');
        assert.equal(referencePlatform, `reference_platform=${firstLinux?.os_version ?? ''}`);
        assert.deepEqual(JSON.parse(plannedStages.slice('stages='.length)), stages, `Stages for ${selection}`);
        assert.deepEqual(
            JSON.parse(plannedPlatforms.slice('platforms='.length)),
            expected,
            `Platforms for ${selection}`
        );
    }
    plan(subsetNames.join(','), output, 'catalog');
    const [, , catalogReferencePlatform] = readFileSync(output, 'utf8').trimEnd().split('\n');
    assert.equal(catalogReferencePlatform, 'reference_platform=');
    plan(subsetNames.join(','), output, 'region_manipulation');
    const [, , regionReferencePlatform] = readFileSync(output, 'utf8').trimEnd().split('\n');
    assert.equal(
        regionReferencePlatform,
        `reference_platform=${subset.find((platform) => platform.os === 'linux')?.os_version ?? ''}`
    );

    assert.throws(() => plan('macos-15', output), {
        status: 1,
        stdout: /::error::Unknown platform 'macos-15'\./,
    });

    const jobsFile = join(directory, 'jobs.json');
    const referenceJob = 'Verify scientific FITS references';
    const firstLinuxName = subset.find((item) => item.os === 'linux')?.os_version ?? '';
    const workflowJobs = (stages, scientificResult) =>
        subset.flatMap((platform) => {
            const jobs = ['Build', 'Prepare ICD-RxJS', ...stages].map((name) => ({
                name: `ICD / ${platform.os_version} / ${name}`,
                conclusion: 'success',
            }));
            if (platform.os_version === firstLinuxName && scientificResult) {
                jobs.push({
                    name: `ICD / ${platform.os_version} / ${referenceJob}`,
                    conclusion: scientificResult,
                    html_url: 'https://example.com/verification',
                });
            }
            return jobs;
        });

    for (const [selected, refPlatform, scientificResult, status, result, row] of [
        [['cursor'], firstLinuxName, 'success', 0, 'All 10 jobs passed.', true],
        [['cursor'], firstLinuxName, 'failure', 1, '9 of 10 jobs passed.', true],
        [['cursor'], firstLinuxName, null, 1, '9 of 10 jobs passed.', true],
        [['catalog'], '', null, 0, 'All 9 jobs passed.', false],
    ]) {
        writeFileSync(jobsFile, JSON.stringify(workflowJobs(selected, scientificResult)));
        const report = spawnSync('bash', ['.github/scripts/summarize_icd_run.sh'], {
            encoding: 'utf8',
            env: {
                ...process.env,
                JOBS_FILE: jobsFile,
                STAGES: JSON.stringify(selected),
                PLATFORMS: JSON.stringify(subset),
                REFERENCE_PLATFORM: refPlatform,
                GITHUB_STEP_SUMMARY: '',
            },
        });
        assert.equal(report.status, status, report.stderr);
        assert.ok(report.stdout.includes(result), report.stdout);
        assert.equal(report.stdout.includes(`| ${referenceJob} | n/a |`), row, report.stdout);
    }
} finally {
    rmSync(directory, { recursive: true, force: true });
}
console.log(`Verified platform input on all three dispatch forms, ${selections.length} valid selections, and one invalid selection`);

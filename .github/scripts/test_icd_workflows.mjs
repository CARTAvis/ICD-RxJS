import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';

function workflow(name) {
    return parse(readFileSync(`.github/workflows/${name}.yml`, 'utf8'));
}

const stages = readdirSync('ICD_test_stages')
    .filter((file) => file.endsWith('.tests'))
    .map((file) => file.slice(0, -'.tests'.length))
    .sort();

const singleStage = workflow('single_stage_icd_tests').on.workflow_dispatch.inputs.stage;
assert.equal(singleStage.type, 'choice');
assert.deepEqual([...singleStage.options].sort(), stages, 'Single Stage options must match ICD_test_stages');
console.log(`Verified Single Stage options for ${stages.length} stages`);

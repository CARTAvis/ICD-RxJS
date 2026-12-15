#!/bin/bash
#
# Turn the stages and platforms asked for into the JSON matrices that icd_run.yml runs.
#
# Reads STAGES and PLATFORMS from the environment: names separated by spaces or commas, or "all".
# A stage is a file ICD_test_stages/<name>.tests, and a platform an os_version in
# .github/icd_platforms.json. Run from the root of ICD-RxJS. Writes `stages` (a JSON array of
# names), `platforms` (selected entries), and `reference_platform` (first Linux platform or empty)
# to $GITHUB_OUTPUT, and a
# summary to $GITHUB_STEP_SUMMARY, when they are set. Exits non-zero on an unknown or empty choice.

set -euo pipefail

STAGES_DIR=ICD_test_stages
PLATFORMS_FILE=.github/icd_platforms.json

# Split a list of names separated by spaces or commas into one name a line.
split_names() {
    tr ', ' '\n\n' <<< "$1" | sed '/^$/d'
}

known_stages=$(find "$STAGES_DIR" -maxdepth 1 -name '*.tests' -exec basename {} .tests \; | sort)
known_platforms=$(jq -r '.[].os_version' "$PLATFORMS_FILE")

if [ "$(echo "${STAGES:-}" | tr -d ' ')" = all ]; then
    stages=$known_stages
else
    stages=$(split_names "${STAGES:-}" | sort -u)
fi
if [ "$(echo "${PLATFORMS:-all}" | tr -d ' ')" = all ]; then
    platforms=$known_platforms
else
    platforms=$(split_names "${PLATFORMS:-}" | awk '!seen[$0]++')
fi

errors=0
if [ -z "$stages" ]; then
    echo "::error::No stage was chosen."
    errors=1
fi
if [ -z "$platforms" ]; then
    echo "::error::No platform was chosen."
    errors=1
fi
for stage in $stages; do
    if ! grep -qxF -- "$stage" <<< "$known_stages"; then
        echo "::error::Unknown stage '$stage'. Stages are: $(echo $known_stages)"
        errors=1
    fi
done
for platform in $platforms; do
    if ! grep -qxF -- "$platform" <<< "$known_platforms"; then
        echo "::error::Unknown platform '$platform'. Platforms are: $(echo $known_platforms)"
        errors=1
    fi
done
[ "$errors" -eq 0 ] || exit 1

stages_json=$(printf '%s\n' $stages | jq -R . | jq -cs .)
platforms_json=$(printf '%s\n' $platforms | jq -R . | jq -cs . |
    jq -c --slurpfile all "$PLATFORMS_FILE" '[.[] as $name | $all[0][] | select(.os_version == $name)]')

echo "Stages: $stages_json"
echo "Platforms: $(jq -c '[.[].os_version]' <<< "$platforms_json")"
if [ -n "${GITHUB_OUTPUT:-}" ]; then
    echo "stages=$stages_json" >> "$GITHUB_OUTPUT"
    echo "platforms=$platforms_json" >> "$GITHUB_OUTPUT"
    # Each Linux host can read the same QA images. Select one in dispatch order only when
    # at least one selected stage has scientific reference checks.
    reference_platform=""
    if bash scientific_reference/verify_stage_references.sh --has-stage "$stages_json"; then
        reference_platform=$(jq -r 'first(.[] | select(.os == "linux") | .os_version) // ""' <<< "$platforms_json")
    fi
    echo "reference_platform=$reference_platform" >> "$GITHUB_OUTPUT"
fi
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    {
        echo "**Stages:** $(echo $stages)"
        echo
        echo "**Platforms:** $(echo $platforms)"
    } >> "$GITHUB_STEP_SUMMARY"
fi

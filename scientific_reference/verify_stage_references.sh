#!/bin/bash
#
# Single source of truth for which ICD stages have scientific reference checks and how to run them.
#
# Usage:
#   verify_stage_references.sh --stages
#   verify_stage_references.sh --has-stage <stages_json>
#   verify_stage_references.sh <stages_json> <qa_directory> <fixture_directory>

set -euo pipefail

VERIFIED_STAGES=(
    cube_histogram
    cursor
    moment
    pv_generator
    region_statistics
    save_image
    vector_overlay
)

if [ "${1:-}" = "--stages" ]; then
    printf '%s\n' "${VERIFIED_STAGES[@]}"
    exit 0
fi

if [ "${1:-}" = "--has-stage" ]; then
    stages_json=${2:?stages_json required}
    for stage in $(jq -r '.[]' <<< "$stages_json"); do
        for known in "${VERIFIED_STAGES[@]}"; do
            if [ "$stage" = "$known" ]; then
                exit 0
            fi
        done
    done
    exit 1
fi

stages_json=${1:?stages_json required}
qa_dir=${2:?qa_directory required}
fixtures_dir=${3:?fixture_directory required}

python -m unittest discover -s scientific_reference

ran_polarization=false
run_polarization() {
    if [ "$ran_polarization" = false ]; then
        python scientific_reference/polarization.py --check "$qa_dir" "$fixtures_dir"
        ran_polarization=true
    fi
}

for stage in $(jq -r '.[]' <<< "$stages_json"); do
    case "$stage" in
        cube_histogram)
            python scientific_reference/cube_histogram.py --check \
                "$qa_dir/supermosaic.10.fits" "$fixtures_dir/supermosaic-cube-histogram.json"
            ;;
        cursor)
            python scientific_reference/image_products.py --check cursor-profiles "$qa_dir" "$fixtures_dir"
            ;;
        moment)
            python scientific_reference/image_products.py --check moment-maps "$qa_dir" "$fixtures_dir"
            python scientific_reference/image_products.py --check small-moment-map "$qa_dir" "$fixtures_dir"
            ;;
        pv_generator)
            python scientific_reference/image_products.py --check pv-diagram "$qa_dir" "$fixtures_dir"
            python scientific_reference/image_products.py --check wide-pv-diagram "$qa_dir" "$fixtures_dir"
            python scientific_reference/image_products.py --check vertical-pv "$qa_dir" "$fixtures_dir"
            ;;
        region_statistics)
            python scientific_reference/image_products.py --check region-statistics "$qa_dir" "$fixtures_dir"
            python scientific_reference/image_products.py --check region-profiles "$qa_dir" "$fixtures_dir"
            run_polarization
            ;;
        save_image)
            python scientific_reference/image_products.py --check saved-crop "$qa_dir" "$fixtures_dir"
            ;;
        vector_overlay)
            run_polarization
            ;;
    esac
done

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
    contour
    cube_histogram
    cursor
    image_fitting
    match
    moment
    pv_generator
    raster_tiles
    region_manipulation
    region_statistics
    save_image
    vector_overlay
)

# Print the stage names of a JSON array, one per line. Fails on anything else, so that a
# bad argument stops the run instead of silently checking nothing. Uses Python, not jq:
# the self-hosted runners have Python (set up by uv) but not jq.
parse_stages() {
    local python
    python=$(command -v python3 || command -v python) || {
        echo "verify_stage_references.sh: python3 or python is required" >&2
        return 1
    }
    "$python" -c '
import json, sys
stages = json.loads(sys.argv[1])
if not isinstance(stages, list) or not all(isinstance(stage, str) for stage in stages):
    sys.exit("stages must be a JSON array of strings, got: " + sys.argv[1])
print("\n".join(stages))
' "$1"
}

if [ "${1:-}" = "--stages" ]; then
    printf '%s\n' "${VERIFIED_STAGES[@]}"
    exit 0
fi

if [ "${1:-}" = "--has-stage" ]; then
    stages_json=${2:?stages_json required}
    stages=$(parse_stages "$stages_json")
    for stage in $stages; do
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
python scientific_reference/request_cases.py --check "$fixtures_dir"

checked_spatial_raster=false
ran_polarization=false
run_polarization() {
    if [ "$ran_polarization" = false ]; then
        python scientific_reference/polarization.py --check "$qa_dir" "$fixtures_dir"
        ran_polarization=true
    fi
}

stages=$(parse_stages "$stages_json")
checked=0
for stage in $stages; do
    case "$stage" in
        contour)
            python scientific_reference/contours.py --check "$fixtures_dir"
            ;;
        cube_histogram)
            python scientific_reference/cube_histogram.py --check \
                "$qa_dir/supermosaic.10.fits" "$fixtures_dir/supermosaic-cube-histogram.json"
            ;;
        cursor)
            python scientific_reference/image_products.py --check cursor-profiles "$qa_dir" "$fixtures_dir"
            if [ "$checked_spatial_raster" = false ]; then
                python scientific_reference/spatial_raster.py --check "$fixtures_dir"
                checked_spatial_raster=true
            fi
            ;;
        image_fitting)
            python scientific_reference/image_fitting.py --check "$fixtures_dir"
            ;;
        match)
            python scientific_reference/matching.py --check "$qa_dir" "$fixtures_dir"
            ;;
        moment)
            python scientific_reference/image_products.py --check moment-maps "$qa_dir" "$fixtures_dir"
            python scientific_reference/image_products.py --check small-moment-map "$qa_dir" "$fixtures_dir"
            python scientific_reference/moment_pv_products.py --check moment-products "$qa_dir" "$fixtures_dir"
            ;;
        pv_generator)
            python scientific_reference/image_products.py --check pv-diagram "$qa_dir" "$fixtures_dir"
            python scientific_reference/image_products.py --check wide-pv-diagram "$qa_dir" "$fixtures_dir"
            python scientific_reference/image_products.py --check vertical-pv "$qa_dir" "$fixtures_dir"
            python scientific_reference/moment_pv_products.py --check pv-cuts "$qa_dir" "$fixtures_dir"
            python scientific_reference/moment_pv_products.py --check pv-previews "$qa_dir" "$fixtures_dir"
            ;;
        raster_tiles)
            if [ "$checked_spatial_raster" = false ]; then
                python scientific_reference/spatial_raster.py --check "$fixtures_dir"
                checked_spatial_raster=true
            fi
            ;;
        region_manipulation)
            python scientific_reference/exports.py --check "$fixtures_dir"
            ;;
        region_statistics)
            python scientific_reference/image_products.py --check region-statistics "$qa_dir" "$fixtures_dir"
            python scientific_reference/image_products.py --check region-profiles "$qa_dir" "$fixtures_dir"
            run_polarization
            ;;
        save_image)
            python scientific_reference/image_products.py --check saved-crop "$qa_dir" "$fixtures_dir"
            python scientific_reference/exports.py --check "$fixtures_dir"
            ;;
        vector_overlay)
            run_polarization
            ;;
        *)
            continue
            ;;
    esac
    echo "Checked the scientific references of stage $stage"
    checked=$((checked + 1))
done

if [ "$checked" -eq 0 ]; then
    echo "verify_stage_references.sh: no stage in $stages_json has scientific reference checks" >&2
    exit 1
fi

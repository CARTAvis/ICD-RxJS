#!/bin/bash
set -e  # stop on first failure

# Only the PERF_ tests: USAGE_REGION_STATS is a scenario for carta-usage, on an image that is not in the image set.
ICD_TIMING_REPORT=1 npm test -- src/performance/PERF_ > perf-test.log 2>&1

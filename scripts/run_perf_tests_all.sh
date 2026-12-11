#!/bin/bash
set -e  # stop on first failure

ICD_TIMING_REPORT=1 npm test -- src/performance > perf-test.log 2>&1

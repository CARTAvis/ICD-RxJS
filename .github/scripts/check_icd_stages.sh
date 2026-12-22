#!/usr/bin/env bash
# Compare sorted paths without deduplicating so a repeated entry fails too.
set -eu
export LC_ALL=C
diff -u <(find src/test -type f -name '*.test.ts' | sort) <(sort ICD_test_stages/*.tests)

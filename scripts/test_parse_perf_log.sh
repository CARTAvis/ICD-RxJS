#!/bin/bash
set -euo pipefail

script_dir=$(cd "$(dirname "$0")" && pwd)
log=$(mktemp)
trap 'rm -f "$log"' EXIT

cat > "$log" <<'EOF'
·-
PASS src/performance/pass.test.ts
    ✓ PV Response should arrived within 2000 ms (1203 ms)
    ○ RasterTileData responses should arrive within 2000 ms (0 ms)
x·
FAIL src/performance/fail.test.ts
    ✕ SPECTRAL_PROFILE_DATA stream should arrive within 2000 ms (4 ms)
    ✓ Receive a series of moment progress within 2000 ms (8 ms)
.
PASS src/performance/next.test.ts
    ✓ ContourImageData responses should arrive within 2000 ms (100 ms) (1540 ms)

Summary of all failing tests:
 FAIL  src/performance/fail.test.ts > SPECTRAL_PROFILE_DATA stream should arrive within 2000 ms
EOF

actual=$(bash "$script_dir/parse_perf_log.sh" "$log")
diff -u - <(printf '%s\n' "$actual") <<'EOF'
PASS src/performance/pass.test.ts -> PV Response should arrived within -> 1203 ms
PASS src/performance/next.test.ts -> ContourImageData responses should arrive within -> 1540 ms
EOF

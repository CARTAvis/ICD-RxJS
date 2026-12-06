#!/bin/bash
#
# Run one ICD test stage against a running carta_backend, restarting the backend if it dies.
#
# Both CI actions used to carry their own copy of this loop. Keeping them in step meant editing the
# same logic twice, once as ordinary shell and once as a backslash-escaped string inside
# `apptainer exec ... /bin/bash -c "..."`, where every quote and every `$` has to be escaped by hand
# and a mistake is a runtime error on a self-hosted runner rather than something a reviewer can see.
#
# Usage: run_test_stage.sh SRC_DIR BUILD_DIR PORT STAGE_NAME LOG_FILE [MAX_RESTARTS]
#
# Runs every file listed in ICD_test_stages/STAGE_NAME.tests, one `npm test` each, and exits
# non-zero if any file failed twice, any file did not run, or the backend crashed in a way that is
# not listed in known_backend_crashes.txt. A known crash is reported as a warning and handled like
# any other -- restart, retry -- but does not by itself fail the stage. SRC_DIR and BUILD_DIR are
# needed only to restart the backend with the invocation it was started with.
#
# Deliberately no `set -u`, unlike its sibling scripts: bash 3.2 -- which is what macOS runs `run:`
# blocks with -- treats "${empty_array[@]}" as an unbound variable, and this script cannot avoid
# expanding arrays which are empty on a clean run. `set -e` is left out for the same reason it is
# left out of the actions: every command whose failure matters is already tested by hand, and the
# ones whose failure does not matter (a test file failing, a liveness probe) are the normal path.

# A stage tolerates this many crashes and keeps testing. Past it the backend is not coming back in
# any useful sense, and the remaining files would each report the same connection failure.
DEFAULT_MAX_RESTARTS=3
# A restart gets a shorter budget than the 120s cold start. The binary is warm by now, and the job
# itself is capped: three restarts at the full budget would spend the cap on waiting and get the
# stage cancelled before it could report anything, which is exactly how this showed up -- an
# exit 143 in the middle of a restart. 90s still leaves 30s an attempt, which is what the old
# harness allowed a restart.
RESTART_TIMEOUT=90

src_dir=${1:-}
build_dir=${2:-}
port=${3:-}
stage_name=${4:-}
log_file=${5:-}
max_restarts=${6:-$DEFAULT_MAX_RESTARTS}

if [ -z "$src_dir" ] || [ -z "$build_dir" ] || [ -z "$port" ] || [ -z "$stage_name" ] || [ -z "$log_file" ]; then
    echo "usage: $0 SRC_DIR BUILD_DIR PORT STAGE_NAME LOG_FILE [MAX_RESTARTS]" >&2
    exit 2
fi

# This script lives in ICD-RxJS/scripts/, so the checkout it belongs to is its own grandparent.
# Derived rather than passed in: the two actions put the checkout in different places, and a path
# which disagreed with the script actually running would be the kind of mistake that only shows up
# on a runner.
script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
icd_dir=$(dirname "$script_dir")

stage_file="$icd_dir/ICD_test_stages/$stage_name.tests"
if [ ! -f "$stage_file" ]; then
    echo "no such test stage: $stage_file" >&2
    exit 2
fi

if ! cd "$icd_dir"; then
    echo "no such ICD-RxJS directory: $icd_dir" >&2
    exit 2
fi

cat "$stage_file"

# Read with a loop rather than mapfile: macOS ships bash 3.2, which does not have it. The
# `|| [ -n "$line" ]` keeps the last entry of a file with no trailing newline.
test_files=()
while IFS= read -r line || [ -n "$line" ]; do
    test_files+=("$line")
done < "$stage_file"

failed_tests=()
retried_tests=()
crash_sites=()
known_crash_sites=()
skipped_tests=()
restarts=0

# The index of the last file which will actually run, so that a crash on it can be reported
# without waiting for a replacement backend that nothing is left to use.
last_index=-1
for test_index in "${!test_files[@]}"; do
    if [ -n "${test_files[$test_index]}" ]; then
        last_index=$test_index
    fi
done

known_crashes_file="$script_dir/known_backend_crashes.txt"

# The size of the backend log when the running backend was started. The log is appended to across
# restarts, so what a crash wrote is whatever follows this offset, and an earlier crash's report
# is never mistaken for the current one's.
log_size() {
    if [ -f "$log_file" ]; then
        # No arithmetic on the raw output: macOS wc pads it with spaces
        echo $(($(wc -c < "$log_file")))
    else
        echo 0
    fi
}
log_offset=$(log_size)

# Whether every pattern of the current known_backend_crashes.txt entry matches what the backend
# wrote since log_offset. An entry with no patterns matches nothing.
entry_patterns=()
entry_matches() {
    [ ${#entry_patterns[@]} -ne 0 ] || return 1
    local pattern
    for pattern in "${entry_patterns[@]}"; do
        tail -c +$((log_offset + 1)) "$log_file" | grep -q -E -e "$pattern" || return 1
    done
    return 0
}

# Whether what the backend wrote since log_offset matches an entry of known_backend_crashes.txt.
# Entries are separated by blank lines, and a crash matches an entry when it matches every
# pattern in it, so that one entry can pin both where the crash happened and how it got there.
is_known_crash() {
    [ -f "$known_crashes_file" ] && [ -f "$log_file" ] || return 1
    local line trimmed
    entry_patterns=()
    while IFS= read -r line || [ -n "$line" ]; do
        trimmed="${line#"${line%%[![:space:]]*}"}"
        case "$trimmed" in
            '#'*) continue ;;
            '')
                entry_matches && return 0
                entry_patterns=()
                ;;
            *) entry_patterns+=("$trimmed") ;;
        esac
    done < "$known_crashes_file"
    entry_matches
}

# Whether the backend survived TEST_FILE. A crash is recorded either way; MORE_TO_RUN, if set,
# says that something is still going to be run against the backend and it is therefore worth
# bringing back. Returns non-zero when the stage has to be abandoned.
check_backend() {
    local test_file=$1 more_to_run=$2

    if bash "$script_dir/wait_for_backend.sh" "$port" 0 "$log_file"; then
        return 0
    fi

    if is_known_crash; then
        known_crash_sites+=("$test_file")
        # A GitHub annotation, so that a stage passing over a known crash still shows it
        echo "::warning::carta_backend crashed after $test_file with a crash listed in known_backend_crashes.txt"
    else
        crash_sites+=("$test_file")
    fi

    # Nothing else was going to run, so the crash is the whole of the news. Restarting here would
    # spend the restart budget -- and the job's, which is what once turned a reportable crash into
    # an exit 143 -- on a stage that is already over.
    if [ -z "$more_to_run" ]; then
        echo "carta_backend crashed after $test_file"
        return 0
    fi

    if [ "$restarts" -ge "$max_restarts" ]; then
        echo "carta_backend crashed after $test_file and has already been restarted $restarts times; abandoning the rest of the stage"
        return 1
    fi
    restarts=$((restarts + 1))
    log_offset=$(log_size)
    echo "carta_backend crashed after $test_file; restarting ($restarts of $max_restarts)"
    if ! bash "$script_dir/start_backend.sh" "$src_dir" "$build_dir" "$port" "$log_file" "$RESTART_TIMEOUT"; then
        echo "carta_backend could not be restarted; abandoning the rest of the stage"
        return 1
    fi
    return 0
}

for test_index in "${!test_files[@]}"; do
    test_file="${test_files[$test_index]}"
    [ -n "$test_file" ] || continue  # Skip empty lines

    first_attempt_failed=''
    if ! CI=true npm test -- "$test_file"; then
        first_attempt_failed=yes
    fi

    # A backend which has died takes every remaining file in the stage with it, each reporting a
    # connection failure instead of the crash which actually caused it. The tests hold no state in
    # the backend -- every file connects and loads for itself -- so a fresh backend lets the rest of
    # the stage run for real. A retry still to come counts as a reason to bring it back, just as
    # another file does.
    more_to_run=''
    if [ -n "$first_attempt_failed" ] || [ "$test_index" -ne "$last_index" ]; then
        more_to_run=yes
    fi
    if ! check_backend "$test_file" "$more_to_run"; then
        # A file whose retry cannot run has failed: on the last file nothing else would fail the
        # stage, and a crash listed in known_backend_crashes.txt does not either.
        if [ -n "$first_attempt_failed" ]; then
            failed_tests+=("$test_file")
        fi
        skipped_tests=("${test_files[@]:$((test_index + 1))}")
        break
    fi

    # The retry comes after the liveness check so that a file which failed because the backend died
    # underneath it is retried against the replacement rather than against nothing. One retry,
    # reported either way: the harness this replaces retried silently, which made a file that failed
    # once and passed once look exactly like a clean one.
    if [ -n "$first_attempt_failed" ]; then
        echo "$test_file failed; retrying once"
        if CI=true npm test -- "$test_file"; then
            retried_tests+=("$test_file")
        else
            failed_tests+=("$test_file")
        fi

        # A retry can take the backend down exactly as a first attempt can, and checking here
        # rather than leaving it to the next file keeps the crash on the file which caused it and
        # keeps the next file from being run against a backend which is already gone. On the last
        # file of a stage this is the only thing which reports the crash at all.
        more_to_run=''
        if [ "$test_index" -ne "$last_index" ]; then
            more_to_run=yes
        fi
        if ! check_backend "$test_file" "$more_to_run"; then
            skipped_tests=("${test_files[@]:$((test_index + 1))}")
            break
        fi
    fi
done

if [ ${#crash_sites[@]} -ne 0 ]; then
    echo "carta_backend crashed after:"
    printf '  %s\n' "${crash_sites[@]}"
fi

if [ ${#known_crash_sites[@]} -ne 0 ]; then
    echo "carta_backend crashed, with a crash listed in known_backend_crashes.txt, after:"
    printf '  %s\n' "${known_crash_sites[@]}"
fi

if [ ${#retried_tests[@]} -ne 0 ]; then
    echo "The following tests failed once and passed on a retry:"
    printf '  %s\n' "${retried_tests[@]}"
fi

# Filtered rather than printed directly: slicing a bash 3.2 array past its last element yields one
# empty string rather than nothing, which would otherwise be reported as a test that did not run.
remaining_tests=()
for skipped_test in "${skipped_tests[@]}"; do
    if [ -n "$skipped_test" ]; then
        remaining_tests+=("$skipped_test")
    fi
done
if [ ${#remaining_tests[@]} -ne 0 ]; then
    echo "The following tests did not run:"
    printf '  %s\n' "${remaining_tests[@]}"
fi

if [ ${#failed_tests[@]} -ne 0 ]; then
    echo "The following tests failed:"
    printf '  %s\n' "${failed_tests[@]}"
fi

# A crash fails the stage even when every test which managed to run passed: the point of this
# harness is that a backend dying is itself the result worth reporting. The exception is a crash
# listed in known_backend_crashes.txt, which has been reported already. Tests which did not run
# fail the stage on their own, since a run of known crashes can use up the restarts.
if [ ${#failed_tests[@]} -ne 0 ] || [ ${#crash_sites[@]} -ne 0 ] || [ ${#remaining_tests[@]} -ne 0 ]; then
    exit 1
fi
exit 0

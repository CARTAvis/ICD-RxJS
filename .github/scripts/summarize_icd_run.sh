#!/bin/bash
#
# Write a table of an ICD run's results: one row per stage (and Build and Prepare), one column
# per platform.
#
# Reads from the environment:
#   STAGES, PLATFORMS  The JSON arrays that plan_icd_run.sh wrote: the stage names, and the
#                      icd_platforms.json entries of the platforms.
#   JOBS_FILE          A JSON array of the run's jobs, as the GitHub API lists them. When it is
#                      unset, the jobs of run RUN_ID in REPOSITORY are read with gh, which needs
#                      GH_TOKEN with permission to read actions.
# Writes the table to $GITHUB_STEP_SUMMARY when it is set, else to stdout. Exits non-zero when any
# job of the table did not succeed, so that the run's last check gives its result.

set -euo pipefail

if [ -z "${JOBS_FILE:-}" ]; then
    JOBS_FILE=$(mktemp)
    trap 'rm -f "$JOBS_FILE"' EXIT
    # By default the API lists the latest attempt of each job, so a re-run job counts once.
    # Keep pages small and retry transient API errors on large ICD matrices.
    fetched=false
    for attempt in 1 2 3; do
        if gh api --paginate "repos/$REPOSITORY/actions/runs/$RUN_ID/jobs?per_page=30" -q '.jobs[]' |
            jq -s . > "$JOBS_FILE"; then
            fetched=true
            break
        fi
        if [ "$attempt" -lt 3 ]; then
            sleep "$attempt"
        fi
    done
    if [ "$fetched" != true ]; then
        echo "Failed to retrieve workflow jobs after 3 attempts" >&2
        exit 1
    fi
fi

summary=$(jq -r \
    --argjson stages "$STAGES" \
    --argjson platforms "$PLATFORMS" '
    # Job names end in "<platform> / <job>", after the names of the calling jobs.
    (map({key: (.name | split(" / ") | .[-2:] | join(" / ")), value: .}) | from_entries) as $jobs
    | [$platforms[].os_version] as $columns
    | (["Build", "Prepare ICD-RxJS"] + $stages) as $rows
    | def minutes: if .started_at and .completed_at
          then ((.completed_at | fromdate) - (.started_at | fromdate)) as $s | if $s < 60 then "<1 min" else "\($s / 60 | round) min" end
          else "" end;
      def mark: {success: "✅", failure: "❌", cancelled: "🚫", skipped: "⏭️", timed_out: "⏱️"}[.conclusion // ""] // "❔";
      def cell($row; $column): $jobs[$column + " / " + $row] as $job
          | if $job == null then "–"
            elif $job.conclusion == "success" then "✅ \($job | minutes)"
            else "[\($job | mark) \($job.conclusion // $job.status)](\($job.html_url))" end;
      [$rows[] as $row | $columns[] as $column | $jobs[$column + " / " + $row] | select(. == null or .conclusion != "success")] as $bad
    | ([$rows[] as $row | $columns[] | select($jobs[. + " / " + $row].conclusion == "success")] | length) as $passed
    | "## ICD results",
      "",
      (if ($bad | length) == 0
       then "All \($passed) jobs passed."
       else "\($passed) of \(($rows | length) * ($columns | length)) jobs passed. – means the job did not run, because a job it needs failed." end),
      "",
      "| | " + ($columns | join(" | ")) + " |",
      "|---|" + ($columns | map("---") | join("|")) + "|",
      ($rows[] as $row | "| \($row) | " + ([$columns[] as $column | cell($row; $column)] | join(" | ")) + " |"),
      "",
      "ok=\(($bad | length) == 0)"
    ' "$JOBS_FILE")

ok=$(tail -n 1 <<< "$summary")
table=$(sed '$d' <<< "$summary")
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    echo "$table" >> "$GITHUB_STEP_SUMMARY"
else
    echo "$table"
fi
[ "$ok" = ok=true ]

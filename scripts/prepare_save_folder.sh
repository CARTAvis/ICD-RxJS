#!/bin/bash
#
# Give one CI backend a save folder of its own, empty at the start of each workflow run.
#
# Usage: prepare_save_folder.sh CONFIG_JSON PORT [IMAGES_DIR]
#
# Points the "save" folder of CONFIG_JSON at set_QA/tmp/PORT, then deletes and recreates that
# folder under IMAGES_DIR (by default /images, the backend's top-level folder in CI).
#
#   - Its own folder: runners which share a host share /images, and two backends writing the same
#     file in set_QA/tmp at once leave a corrupt image which crashes the backend that opens it. Each
#     runner has its own port, so a folder per port is a folder per runner.
#   - Empty each run: tests write their outputs under names unique to the run, so that a file is
#     read back only if this run wrote it, and there is no message to delete a file. Without this,
#     every run would leave its files behind on the self-hosted runners, and a test which lists the
#     save folder would read more of them each time.

set -eu

config=$1
port=$2
images_dir=${3:-/images}

# The port becomes part of a path given to rm -rf: anything but a number is a mistake
if ! [[ "$port" =~ ^[0-9]+$ ]]; then
    echo "prepare_save_folder.sh: port must be a number, got '$port'" >&2
    exit 1
fi

folder="set_QA/tmp/$port"
perl -p -i -e "s#\"set_QA/tmp\"#\"$folder\"#" "$config"
if ! grep -q "\"save\": \"$folder\"" "$config"; then
    echo "prepare_save_folder.sh: could not set the save folder in $config to $folder" >&2
    exit 1
fi

rm -rf "${images_dir:?}/$folder"
mkdir -p "$images_dir/$folder"

fixtures_dir="$(cd "$(dirname "$0")/../src/test/fixtures" && pwd)"
for fits_file in "$fixtures_dir"/*.fits "$fixtures_dir"/*.fits.gz; do
    [ -e "$fits_file" ] || continue
    cp "$fits_file" "$images_dir/$folder/"
done

echo "Save folder: $images_dir/$folder (empty)"

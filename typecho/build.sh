#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
rm -f KuroCat.zip
zip -r KuroCat.zip KuroCat -x '*/.DS_Store'
echo "Built $(pwd)/KuroCat.zip"

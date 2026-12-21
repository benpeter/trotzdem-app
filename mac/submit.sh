#!/bin/bash
# Uploads mac/build/Trotzdem.pkg with the texts in fastlane/metadata and submits it to App Review; Apple
# releases it on approval. fastlane is part of GitHub's macOS runners.
set -euo pipefail
cd "$(dirname "$0")/.."
api="$RUNNER_TEMP/keys/api.json"
python3 - "$RUNNER_TEMP/keys/AuthKey_$ASC_KEY_ID.p8" > "$api" <<'PY'
import json, os, sys
print(json.dumps({'key_id': os.environ['ASC_KEY_ID'], 'issuer_id': os.environ['ASC_ISSUER_ID'], 'key': open(sys.argv[1]).read()}))
PY
export FASTLANE_OPT_OUT_USAGE=1 FASTLANE_SKIP_UPDATE_CHECK=1
fastlane deliver --api_key_path "$api" --app_identifier com.benpeter.trotzdem --platform osx \
  --pkg mac/build/Trotzdem.pkg --app_version "$(sed 's/^v//' <<< "$GITHUB_REF_NAME")" \
  --metadata_path fastlane/metadata --skip_screenshots true --force true --run_precheck_before_submit false \
  --submit_for_review true --automatic_release true \
  --submission_information '{"add_id_info_uses_idfa": false, "export_compliance_uses_encryption": false}'

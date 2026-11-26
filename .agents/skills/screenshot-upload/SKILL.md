---
name: screenshot-upload
description: Upload screenshots to the configured Google Cloud Storage bucket for pull request descriptions, using cloud-agent credentials or local service-account impersonation.
version: 1.0
---

# Screenshot upload

Use a unique object name to avoid overwriting existing files. Set
`SCREENSHOT_PATH` to the captured screenshot and `SCREENSHOT_NAME` to the
desired object name before running the commands.

## Copilot cloud agent

Use the JSON service-account key in the `GCP_SERVICE_ACCOUNT_KEY` repository
Agents secret and `BUCKET_NAME` from the environment or an Agents secret.
Keep the key out of the repository, logs, and chat. Run the access check and
uploads in the same shell so the temporary credential file is removed on exit:

```sh
set +x
set -eu
: "${GCP_SERVICE_ACCOUNT_KEY:?GCP_SERVICE_ACCOUNT_KEY must be set}"
: "${BUCKET_NAME:?BUCKET_NAME must be set}"
umask 077
KEY_FILE="$(mktemp)"
trap 'rm -f "$KEY_FILE"' EXIT
printf '%s' "$GCP_SERVICE_ACCOUNT_KEY" > "$KEY_FILE"
export CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE="$KEY_FILE"

gcloud storage ls "gs://${BUCKET_NAME}/"
gcloud storage cp --if-generation-match=0 "$SCREENSHOT_PATH" \
  "gs://${BUCKET_NAME}/screenshots/${SCREENSHOT_NAME}"
```

The key authenticates as the service account, so do not add
`--impersonate-service-account` in cloud sessions. Do not print or commit the
key, and do not leave credential files in the workspace.

## Local sessions

If an authenticated user has permission to impersonate the service account,
use `BUCKET_NAME` and `SERVICE_ACCOUNT_EMAIL` from the environment. From the
repository root, load `.env.gcloud` if present; its values override any
existing environment variables. Only source a file you trust, as it is shell
code. The file is git-ignored and must not contain credentials or keys.

```sh
set +x
set -eu
if [ -f .env.gcloud ]; then
  . ./.env.gcloud
fi
: "${BUCKET_NAME:?BUCKET_NAME must be set}"
: "${SERVICE_ACCOUNT_EMAIL:?SERVICE_ACCOUNT_EMAIL must be set}"
: "${SCREENSHOT_PATH:?SCREENSHOT_PATH must be set}"
: "${SCREENSHOT_NAME:?SCREENSHOT_NAME must be set}"

gcloud storage ls "gs://${BUCKET_NAME}/" \
  --impersonate-service-account="$SERVICE_ACCOUNT_EMAIL"
gcloud storage cp --if-generation-match=0 "$SCREENSHOT_PATH" \
  "gs://${BUCKET_NAME}/screenshots/${SCREENSHOT_NAME}" \
  --impersonate-service-account="$SERVICE_ACCOUNT_EMAIL"
```

Embed a URL that PR reviewers can access; a `gs://` path alone is not an
embedded image. Do not change bucket access policies to make screenshots
public. If bucket access or a suitable image URL is unavailable, use another
approved upload method or explain the limitation in the PR description. If all
available authentication routes fail, ask the user whether they want to retry
authentication or manually configure the required credentials and settings
through an appropriate secure local secret mechanism. Never ask them to paste
service-account keys or other secrets into chat, logs, or the repository.

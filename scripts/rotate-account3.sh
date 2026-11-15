#!/usr/bin/env bash
# Rotate account3 (DistroKid) Google MCP tokens from a laptop, encrypt with
# age, drop into the Dropbox folder watched by nanoclaw on the Mac Mini.
#
# Prereqs on this laptop:
#   - age (brew install age)
#   - Node + npx
#   - ~/.config/google-drive-mcp-account3/gcp-oauth.keys.json (OAuth client)
#   - ~/Dropbox/AndysDropBox/Account3/ exists and is syncing
#
# Usage:
#   ./rotate-account3.sh drive
#   ./rotate-account3.sh calendar
#   ./rotate-account3.sh gmail
#
# gmail prereqs (in addition to the above): this repo checked out on the laptop,
# and `npm install` run once in container/mcp-servers/gmail. The gmail OAuth
# client keys must be at ~/.gmail-mcp-account3/.gmail-mcp/gcp-oauth.keys.json.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

# Defaults; the gmail case overrides these.
OUT_PREFIX="tokens"
AUTH_DIR=""

# REPLACE WITH THE OUTPUT OF `age-keygen -y ~/.config/nanoclaw/age-identity.txt`
# (the public key — safe to commit; the private key stays on the Mac Mini).
RECIPIENT_PUBKEY="age19xd8clthrrumwvhwzzmutyln7237j9e2kj0ejw7kty5q5q296fgqy3cra0"

DROPBOX_DIR="${HOME}/Dropbox/AndysDropBox/Account3"

usage() {
  echo "Usage: $0 {drive|calendar|gmail}" >&2
  exit 2
}

[[ $# -eq 1 ]] || usage

SERVICE="$1"
case "${SERVICE}" in
  drive)
    TOKENS_PATH="${HOME}/.config/google-drive-mcp-account3/tokens.json"
    KEYS_PATH="${HOME}/.config/google-drive-mcp-account3/gcp-oauth.keys.json"
    AUTH_CMD=(env
      GOOGLE_DRIVE_OAUTH_CREDENTIALS="${KEYS_PATH}"
      GOOGLE_DRIVE_MCP_TOKEN_PATH="${TOKENS_PATH}"
      npx -y "@piotr-agier/google-drive-mcp@1.7.6" auth)
    ;;
  calendar)
    TOKENS_PATH="${HOME}/.config/google-calendar-mcp-account3/tokens.json"
    KEYS_PATH="${HOME}/.config/google-drive-mcp-account3/gcp-oauth.keys.json"
    AUTH_CMD=(env
      GOOGLE_CALENDAR_MCP_TOKEN_PATH="${TOKENS_PATH}"
      GOOGLE_OAUTH_CREDENTIALS="${KEYS_PATH}"
      npx -y "@cocal/google-calendar-mcp@2.6.1" auth)
    ;;
  gmail)
    OUT_PREFIX="credentials"
    GMAIL_DIR="${REPO_ROOT}/container/mcp-servers/gmail"
    TOKENS_PATH="${HOME}/.gmail-mcp-account3/.gmail-mcp/credentials.json"
    KEYS_PATH="${HOME}/.gmail-mcp-account3/.gmail-mcp/gcp-oauth.keys.json"
    AUTH_DIR="${GMAIL_DIR}"
    AUTH_CMD=(env
      GMAIL_OAUTH_PATH="${KEYS_PATH}"
      GMAIL_CREDENTIALS_PATH="${TOKENS_PATH}"
      npm run --silent auth)
    ;;
  *)
    usage
    ;;
esac

# Preflight
command -v age >/dev/null || { echo "age not installed (brew install age)"; exit 1; }
command -v npx >/dev/null || { echo "npx not installed"; exit 1; }
[[ -f "${KEYS_PATH}" ]] || { echo "Missing OAuth keys: ${KEYS_PATH}"; exit 1; }
[[ -d "${DROPBOX_DIR}" ]] || { echo "Missing Dropbox dir: ${DROPBOX_DIR}"; exit 1; }
[[ "${RECIPIENT_PUBKEY}" != age1XXXXXX* ]] || {
  echo "RECIPIENT_PUBKEY placeholder still in script — edit ${0} first."
  exit 1
}

if [[ "${SERVICE}" == "gmail" ]]; then
  [[ -d "${GMAIL_DIR}/node_modules" ]] || {
    echo "Missing ${GMAIL_DIR}/node_modules — run 'npm install' in that dir first."
    exit 1
  }
fi

# Per the OAuth playbook: move existing tokens aside so the auth flow does a
# full reissue, giving us a fresh 7-day refresh_token_expires_in window.
TS="$(date +%Y%m%dT%H%M%S)"
if [[ -f "${TOKENS_PATH}" ]]; then
  mv "${TOKENS_PATH}" "${TOKENS_PATH}.preauth-${TS}"
fi

tokens_ready() {
  [[ -s "${TOKENS_PATH}" ]] && grep -q '"refresh_token"' "${TOKENS_PATH}"
}

# npx spawns node as a child, so signalling only $AUTH_PID would orphan the
# server still holding the callback port.
kill_tree() {
  local child
  for child in $(pgrep -P "$1" 2>/dev/null); do
    kill_tree "${child}"
  done
  kill -TERM "$1" 2>/dev/null || true
}

# Run the auth flow (opens a browser). gmail runs inside the local fork dir so
# `npm run auth` resolves the fork's tsx + entrypoint; drive/calendar run in place.
#
# It runs in the background and we stop it ourselves once the token file lands,
# because the drive MCP's `auth` command does not exit promptly on its own:
# after saving tokens it awaits server.close() before process.exit(), and
# close() waits for every open socket. Browsers open speculative preconnect
# sockets to localhost:3000 that never send a request, and Node will not reap
# those as idle — so the CLI sat there for minutes with the file already
# written. The token file is the only output we need.
if [[ -n "${AUTH_DIR}" ]]; then
  ( cd "${AUTH_DIR}" && exec "${AUTH_CMD[@]}" ) &
else
  "${AUTH_CMD[@]}" &
fi
AUTH_PID=$!
# Background jobs ignore SIGINT in a non-interactive shell, so without this a
# Ctrl-C would kill the script and leave the auth server running.
trap 'kill_tree "${AUTH_PID}"' EXIT

while kill -0 "${AUTH_PID}" 2>/dev/null; do
  if tokens_ready; then
    # Give the callback handler a moment to send the browser its success page.
    sleep 2
    kill_tree "${AUTH_PID}"
    break
  fi
  sleep 1
done
wait "${AUTH_PID}" 2>/dev/null || true
trap - EXIT

[[ -f "${TOKENS_PATH}" ]] || { echo "auth did not produce ${TOKENS_PATH}"; exit 1; }
grep -q '"refresh_token"' "${TOKENS_PATH}" || {
  echo "tokens.json has no refresh_token — aborting"
  exit 1
}

OUT_NAME="${OUT_PREFIX}-account3-${SERVICE}.json.age"
OUT_PATH="${DROPBOX_DIR}/${OUT_NAME}"
TMP_PATH="${OUT_PATH}.tmp"

age -r "${RECIPIENT_PUBKEY}" -o "${TMP_PATH}" "${TOKENS_PATH}"
mv "${TMP_PATH}" "${OUT_PATH}"
sync || true

echo
echo "Dropped ${OUT_NAME} — expect Slack confirmation within 5 minutes."
echo "(File at: ${OUT_PATH})"

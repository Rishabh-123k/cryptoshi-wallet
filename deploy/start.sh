#!/usr/bin/env bash
# Starts cryptoshi's two processes in one machine: the Python engine on 127.0.0.1:8787 (never exposed) and the
# Node server on API_PORT, which serves the web app and proxies the engine. If either exits, the other is stopped
# and the machine exits, so Fly restarts it. Prints no secret values, only which ones are missing.
set -euo pipefail

fail() { echo "start.sh: $*" >&2; exit 1; }

# 1. This image is the PUBLIC demo: it stays simulated. The app treats anything but "false" as on; refuse "false"
#    here unless someone deliberately opted into live trading on this machine.
if [[ "${DRY_RUN:-true}" == [Ff][Aa][Ll][Ss][Ee] && "${CRYPTOSHI_ALLOW_LIVE:-}" != "i-understand-real-funds" ]]; then
  fail "DRY_RUN=false is refused on this deployment. Unset it (fly secrets unset DRY_RUN) or set DRY_RUN=true."
fi

# 2. Secrets that must survive restarts. Without them the server would generate throwaway ones on the
#    ephemeral disk: new wallets signed by a key that disappears on the next deploy, or a customer store that does.
#    FORBIDDEN_SIGNER_PUBKEYS (fly.toml [env]) names the local live wallet's signer, so a copied key can't boot here.
missing=()
for name in DATABASE_URL SESSION_SECRET WALLET_SIGNER_KEY FORBIDDEN_SIGNER_PUBKEYS; do
  [[ -n "${!name:-}" ]] || missing+=("$name")
done
if [[ -z "${TM_API_KEY_JSON:-}" && ! -e "${TM_API_KEY_PATH:-/nonexistent}" ]]; then
  missing+=("TM_API_KEY_JSON")
fi
(( ${#missing[@]} == 0 )) || fail "missing Fly secrets or fly.toml [env]: ${missing[*]} (see DEPLOY.md)"

# 3. The engine's True Markets SDK only takes a key file path, so give it a private temp copy of the key.
if [[ -z "${TM_KEY_FILE:-}" ]]; then
  if [[ -n "${TM_API_KEY_JSON:-}" ]]; then
    keydir="$(mktemp -d)"
    (umask 077; printf '%s' "$TM_API_KEY_JSON" > "$keydir/truemarkets-org-api-key.json")
    export TM_KEY_FILE="$keydir/truemarkets-org-api-key.json"
  elif [[ -f "${TM_API_KEY_PATH:-}" ]]; then
    export TM_KEY_FILE="$TM_API_KEY_PATH"
  fi
fi

export IDT_ENGINE_URL="${IDT_ENGINE_URL:-http://127.0.0.1:8787}"
echo "start.sh: DRY_RUN=${DRY_RUN:-true (default)}; starting engine on 127.0.0.1:8787 and server on :${API_PORT:-4747}"

cd /app/idt
uvicorn idt.api:app --host 127.0.0.1 --port 8787 --no-access-log &
engine=$!

cd /app/idt/app
node_modules/.bin/tsx server/index.ts &
server=$!

stop() { kill -TERM "$engine" "$server" 2>/dev/null || true; }
trap stop TERM INT

set +e
wait -n "$engine" "$server"
status=$?
stop
wait
echo "start.sh: a process exited (status $status); stopping the machine" >&2
exit "$status"

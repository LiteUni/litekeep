#!/usr/bin/env bash

# Sets up and runs the local Cloudflare Workers dev env for a single git worktree,
# without clashing with dev envs running from other worktrees on the same machine.
#
# Usage:
#   devenv shell -- pnpm dev:worktree          # build web, migrate D1, run wrangler dev, seed
#   devenv shell -- pnpm dev:worktree setup    # build web and migrate local D1 only
#
# Env overrides:
#   PORT        wrangler dev port (default: first free port in 8787-8886)
#   DEV_HOST    hostname the browser uses to reach the app (default: 127.0.0.1)

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

WORKTREE_ID="$(basename "$ROOT")"
STATE_DIR="${TMPDIR:-/tmp}/litekeep-state-$WORKTREE_ID"
LOG_FILE="${TMPDIR:-/tmp}/litekeep-dev-$WORKTREE_ID.log"

log() {
    printf '==> %s\n' "$*"
}

port_in_use() {
    lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1
}

pick_port() {
    local start_port="$1" end_port="$2" port
    for port in $(seq "$start_port" "$end_port"); do
        if ! port_in_use "$port"; then
            echo "$port"
            return
        fi
    done
}

ensure_secret() {
    if ! grep -qs "^BETTER_AUTH_SECRET=" apps/worker/.dev.vars 2>/dev/null; then
        log "Creating apps/worker/.dev.vars with random BETTER_AUTH_SECRET"
        local secret
        secret="$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')"
        printf 'BETTER_AUTH_SECRET=%s\n' "$secret" >>apps/worker/.dev.vars
    fi
}

setup() {
    if [ ! -d node_modules ]; then
        log "Installing dependencies"
        pnpm install
    fi

    ensure_secret

    log "Building apps/web"
    pnpm --filter @liteuni/litekeep-web run build

    log "Applying local D1 migrations"
    pnpm --filter @liteuni/litekeep-worker exec wrangler d1 migrations apply litekeep-db --local --persist-to "$STATE_DIR"
}

WORKER_PID=""

cleanup() {
    trap - EXIT INT TERM
    log "Stopping wrangler dev"
    if [ -n "$WORKER_PID" ]; then
        kill -- "-$WORKER_PID" 2>/dev/null || true
    fi
    wait 2>/dev/null || true
}

start() {
    local host="${DEV_HOST:-127.0.0.1}"
    local port="${PORT:-}"
    if [ -z "$port" ]; then
        port="$(pick_port 8787 8886)"
        if [ -z "$port" ]; then
            log "No free port in 8787-8886"
            exit 1
        fi
    elif port_in_use "$port"; then
        log "Port $port is already in use"
        exit 1
    fi

    local base_url="http://$host:$port"
    trap cleanup EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM
    set -m

    log "Starting wrangler dev on $base_url (log: $LOG_FILE)"
    (
        cd apps/worker
        exec pnpm exec wrangler dev --local --persist-to "$STATE_DIR" --ip "$host" --port "$port" --test-scheduled --var "PUBLIC_URL:$base_url" --var "API_URL:$base_url"
    ) >"$LOG_FILE" 2>&1 &
    WORKER_PID=$!

    log "Waiting for /api/health"
    local deadline=$((SECONDS + 120)) api_code
    while :; do
        if ! kill -0 "$WORKER_PID" 2>/dev/null; then
            log "wrangler dev exited. Last lines of $LOG_FILE:"
            tail -n 30 "$LOG_FILE"
            exit 1
        fi
        api_code="$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$base_url/api/health" || true)"
        if [ "$api_code" = 200 ]; then
            break
        fi
        if [ "$SECONDS" -ge "$deadline" ]; then
            log "wrangler dev did not become ready within 2 minutes (status: $api_code)"
            tail -n 30 "$LOG_FILE"
            exit 1
        fi
        sleep 1
    done

    if [ ! -f "$STATE_DIR/.seeded" ]; then
        log "Seeding sample data via @liteuni/litekeep-seed"
        LITEKEEP_URL="$base_url" pnpm --filter @liteuni/litekeep-seed run start
        touch "$STATE_DIR/.seeded"
    fi

    cat <<EOF

LiteKeep is ready at $base_url

Seed users (password: test1234):
  test1@example.com  admin
  test2@example.com  user
  test3@example.com  user

Logs:
  $LOG_FILE

Press Ctrl+C to stop.
EOF

    wait "$WORKER_PID"
}

case "${1:-start}" in
    setup)
        setup
        ;;
    start)
        setup
        start
        ;;
    *)
        echo "Usage: $0 [setup|start]" >&2
        exit 1
        ;;
esac

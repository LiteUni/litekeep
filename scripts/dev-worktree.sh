#!/usr/bin/env bash

# Sets up and runs the dev env (server + web + workers) for a single git worktree,
# without clashing with dev envs running from other worktrees on the same machine.
#
# Usage:
#   devenv shell -- pnpm dev:worktree          # set up, migrate, then run until stopped
#   devenv shell -- pnpm dev:worktree setup    # set up and migrate only
#
# Env overrides:
#   PORT / WEB_PORT    Vite web port (default: first free port in 3100-3199)
#   BACKEND_PORT       Hono API server port (default: first free port in 4100-4199)
#   DEV_HOST           hostname the browser uses to reach the app (default: localhost)
#
# Scripts run through `node --import tsx` rather than the tsx CLI, because the tsx CLI
# opens an IPC socket that sandboxes can block.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

WORKTREE_ID="$(basename "$ROOT")"
LOG_DIR="${TMPDIR:-/tmp}/litekeep-dev-$WORKTREE_ID"

log() {
    printf '==> %s\n' "$*"
}

setup() {
    if [ ! -d node_modules ]; then
        log "Installing dependencies"
        pnpm install
    fi

    # A random secret per worktree keeps localhost sessions isolated across worktrees.
    if ! grep -qs "^BETTER_AUTH_SECRET=" .env 2>/dev/null; then
        log "Adding a random BETTER_AUTH_SECRET to .env"
        echo "BETTER_AUTH_SECRET=$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')" >>.env
    fi
    if ! grep -qs "^DATA_DIR=" .env 2>/dev/null; then
        log "Adding DATA_DIR to .env"
        echo "DATA_DIR=$ROOT/data" >>.env
    fi
    for dir in apps/server apps/web apps/workers packages/db; do
        if [ ! -e "$dir/.env" ]; then
            ln -s "$ROOT/.env" "$dir/.env"
        fi
    done

    if [ ! -d data ]; then
        log "Applying the seed snapshot"
        (cd tools/seed-snapshot && node --import tsx src/apply.ts)
    fi

    log "Migrating the database"
    (cd packages/db && node --import tsx migrate.ts)
    log "Migrating the queue"
    (cd apps/workers && node --import tsx scripts/migrateQueue.ts)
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

SERVER_PID=""
WEB_PID=""
WORKERS_PID=""

cleanup() {
    trap - EXIT INT TERM
    log "Stopping server, web, and workers"
    if [ -n "$WEB_PID" ]; then kill -- "-$WEB_PID" 2>/dev/null || true; fi
    if [ -n "$SERVER_PID" ]; then kill -- "-$SERVER_PID" 2>/dev/null || true; fi
    if [ -n "$WORKERS_PID" ]; then kill -- "-$WORKERS_PID" 2>/dev/null || true; fi
    wait 2>/dev/null || true
}

# Prints the tail of the log of whichever process died and exits.
fail_if_dead() {
    local name pid
    for name in server web workers; do
        case "$name" in
            server) pid=$SERVER_PID ;;
            web) pid=$WEB_PID ;;
            workers) pid=$WORKERS_PID ;;
        esac
        if ! kill -0 "$pid" 2>/dev/null; then
            log "The $name process exited. Last lines of $LOG_DIR/$name.log:"
            tail -n 30 "$LOG_DIR/$name.log"
            exit 1
        fi
    done
}

start() {
    local web_port="${WEB_PORT:-${PORT:-}}"
    if [ -z "$web_port" ]; then
        web_port="$(pick_port 3100 3199)"
        if [ -z "$web_port" ]; then
            log "No free web port in 3100-3199"
            exit 1
        fi
    elif port_in_use "$web_port"; then
        log "Web port $web_port is already in use"
        exit 1
    fi

    local backend_port="${BACKEND_PORT:-}"
    if [ -z "$backend_port" ]; then
        backend_port="$(pick_port 4100 4199)"
        if [ -z "$backend_port" ]; then
            log "No free backend port in 4100-4199"
            exit 1
        fi
    elif port_in_use "$backend_port"; then
        log "Backend port $backend_port is already in use"
        exit 1
    fi

    local host="${DEV_HOST:-localhost}"
    export BACKEND_PORT="$backend_port"
    export PORT="$backend_port"
    export PUBLIC_URL="http://$host:$web_port"

    mkdir -p "$LOG_DIR"
    trap cleanup EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM
    set -m

    log "Starting workers (log: $LOG_DIR/workers.log)"
    (cd apps/workers && exec node --import tsx index.ts) >"$LOG_DIR/workers.log" 2>&1 &
    WORKERS_PID=$!

    log "Starting server on port $backend_port (log: $LOG_DIR/server.log)"
    (cd apps/server && exec node --import tsx src/index.ts) >"$LOG_DIR/server.log" 2>&1 &
    SERVER_PID=$!

    log "Starting web on port $web_port (log: $LOG_DIR/web.log)"
    (cd apps/web && exec pnpm exec vite --host "$host" --port "$web_port" --strictPort) >"$LOG_DIR/web.log" 2>&1 &
    WEB_PID=$!

    log "Waiting for server and web"
    local deadline=$((SECONDS + 120)) api_code web_code
    while :; do
        fail_if_dead
        api_code="$(curl -s -o /dev/null -m 10 -w '%{http_code}' "http://127.0.0.1:$backend_port/api/health" || true)"
        web_code="$(curl -s -o /dev/null -m 10 -w '%{http_code}' "http://127.0.0.1:$web_port/" || true)"
        if [ "$api_code" = 200 ] && [ "$web_code" = 200 ]; then
            break
        fi
        if [ "$SECONDS" -ge "$deadline" ]; then
            log "Services didn't become ready within 2 minutes (server: $api_code, web: $web_code)"
            exit 1
        fi
        sleep 1
    done

    cat <<EOF

LiteKeep is ready at $PUBLIC_URL (API: http://127.0.0.1:$backend_port)

Seed users (password: test1234):
  test1@example.com  admin, 24 bookmarks, owns a shared list
  test2@example.com  user, 7 bookmarks, collaborator on test1's list
  test3@example.com  user, no data

Logs:
  $LOG_DIR/server.log
  $LOG_DIR/web.log
  $LOG_DIR/workers.log

Press Ctrl+C to stop.
EOF

    while :; do
        fail_if_dead
        sleep 2
    done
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

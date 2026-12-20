---
name: dev-env
description: Run the LiteKeep dev environment (workers, server, and web) inside a git worktree and log in as a seeded user. Use when asked to start/run the app, verify a change in the browser, take a screenshot of the web UI, or when the dev server fails to boot.
---

# Running the LiteKeep dev env in a worktree

Many worktrees can run concurrently on the same machine. `devenv shell -- pnpm dev:worktree` (`scripts/dev-worktree.sh`) picks conflict-free ports and isolates state per worktree.

## 1. Start it

Run from the worktree root in the background:

```sh
# run_in_background: true
devenv shell -- pnpm dev:worktree >| $TMPDIR/litekeep-$(basename $PWD)-dev.out 2>&1
```

Wait for readiness:

```sh
for i in $(seq 1 60); do grep -qE "is ready|exited|didn't become" $TMPDIR/litekeep-$(basename $PWD)-dev.out && break; sleep 2; done; tail -20 $TMPDIR/litekeep-$(basename $PWD)-dev.out
```

What `scripts/dev-worktree.sh` does:

1. Sets up missing pieces: runs `pnpm install` if needed, generates a random `BETTER_AUTH_SECRET` and absolute `DATA_DIR` in `.env`, symlinks `.env` into `apps/server`, `apps/web`, `apps/workers`, and `packages/db`, and extracts the latest seed snapshot into `data/`.
2. Runs main DB (`packages/db/migrate.ts`) and queue DB (`apps/workers/scripts/migrateQueue.ts`) migrations.
3. Picks a free web port in `3100-3199` (`WEB_PORT` / `PORT`) and backend port in `4100-4199` (`BACKEND_PORT`), exporting `PUBLIC_URL="http://$DEV_HOST:$WEB_PORT"`.
4. Starts `apps/workers`, `apps/server`, and Vite (`apps/web`, proxying `/api` and `/.well-known` to `BACKEND_PORT`), waiting until `/api/health` and `/` both return 200.
5. Prints the URL, seeded accounts, and log paths (`$TMPDIR/litekeep-dev-<worktree>/{server,web,workers}.log`).

Overrides: `WEB_PORT=3105` (or `PORT=3105`), `BACKEND_PORT=4105`, `DEV_HOST=<host>`. `pnpm dev:worktree setup` runs setup and migrations only.

Web changes hot-reload through Vite; server and worker changes require restarting the script.

## 2. Stop it

Stop the background task cleanly so its `EXIT` trap terminates `server`, `web`, and `workers`. Never kill processes owned by other worktrees; inspect ownership with `lsof -a -p <pid> -d cwd`.

## 3. Log in

Seed users (password: `test1234`):

| Email | Role | Data |
| --- | --- | --- |
| `test1@example.com` | admin | 24 bookmarks (links, notes, an image, a PDF), highlights, rules, prompts, a feed, a webhook; shares "Reading Queue" |
| `test2@example.com` | user | 7 bookmarks (including an import session), editor on test1's "Reading Queue" |
| `test3@example.com` | user | empty, with a pending invite to "Reading Queue" |

Login flow:

1. Navigate to `http://localhost:$WEB_PORT/signin`.
2. Enter email into `input[type='email']` and password into `input[type='password']`, then submit.
3. Wait for navigation to `/dashboard/bookmarks` and seeded bookmarks to appear.

Browser notes:

- Always open the exact host in `PUBLIC_URL` (`localhost` by default, or pass `DEV_HOST=<host>` when using a LAN IP or `127.0.0.1`).
- Cookies are shared across ports on the same host, so another worktree's cookie will be rejected by this worktree's random `BETTER_AUTH_SECRET` until you sign in again.

## 4. Optional services not started by default

- **Meilisearch**: start externally and set `MEILI_ADDR` if full-text or vector search testing is needed.
- **Chrome**: workers run without `BROWSER_WEB_URL` unless set in `.env`.
- **Inference**: set `OPENAI_API_KEY` or `OLLAMA_BASE_URL` in `.env` if testing AI tagging/summarization.

## 5. Troubleshooting and running pieces by hand

- **Use `devenv shell --` for Node/pnpm commands** and `node --import tsx` instead of bare `tsx` CLI when running scripts directly.
- **Stray `packages/db/db.db`**: happens when migrations run with empty `DATA_DIR`. Ensure scripts load `dotenv/config` before importing `@liteuni/litekeep-shared/config`, delete the stray file, and re-run migrations.
- **Queue errors**: run `pnpm db:migrate:queue` (or `cd apps/workers && node --import tsx scripts/migrateQueue.ts`).
- **Reset seed data**: stop the script and run `cd tools/seed-snapshot && node --import tsx src/apply.ts --force`.
- **Separate `$TMPDIR` logs per worktree**: include the worktree name in output paths and redirect with `>|` when `noclobber` is set.

---
name: dev-env
description: Run the LiteKeep Cloudflare Workers dev environment (wrangler dev, local D1/R2/Queues, built web UI) inside a git worktree and log in as a seeded user. Use when asked to start/run the app, verify a change in the browser, take a screenshot of the web UI, or when wrangler dev fails to boot.
---

# Running the LiteKeep dev env in a worktree

Many worktrees can run concurrently on the same machine. `devenv shell -- pnpm dev:worktree` (`scripts/dev-worktree.sh`) picks a conflict-free port and isolates local Wrangler state per worktree.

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

1. Runs `pnpm install` if needed, generates `BETTER_AUTH_SECRET` in `apps/worker/.dev.vars`, and builds `apps/web` (`apps/web/dist`) so the Worker's `ASSETS` binding serves the SPA.
2. Applies local D1 migrations (`packages/db/drizzle`, including `bookmarks_fts`) via `wrangler d1 migrations apply litekeep-db --local --persist-to "$TMPDIR/litekeep-state-<worktree>"`.
3. Picks the first free port in `8787-8886` (`PORT`) on `127.0.0.1` (`DEV_HOST`) and boots `wrangler dev --local --test-scheduled` (log: `$TMPDIR/litekeep-dev-<worktree>.log`), waiting until `/api/health` returns 200.
4. Seeds sample accounts and data via `tools/seed` (`pnpm --filter @liteuni/litekeep-seed run start`) when `$TMPDIR/litekeep-state-<worktree>/.seeded` does not yet exist.

Overrides: `PORT=8790`, `DEV_HOST=<host>`. `pnpm dev:worktree setup` installs deps (if missing), ensures `apps/worker/.dev.vars`, builds `apps/web`, and applies local D1 migrations only.

Stop the background task cleanly so its `EXIT` trap terminates `wrangler dev`. Never kill processes owned by other worktrees; inspect ownership with `lsof -a -p <pid> -d cwd`.

## 2. Log in

Seed users created by `tools/seed` (password: `test1234`):

| Email | Role | Data |
| --- | --- | --- |
| `test1@example.com` | admin | 14 bookmarks (10 links, 2 notes with highlights, 1 image, 1 PDF), 4 tags, 4 lists, rules, prompts, a disabled feed, a webhook; shares "Reading Queue" |
| `test2@example.com` | user | 7 bookmarks (4 links, 1 note, 2 imported notes), editor on test1's "Reading Queue" |
| `test3@example.com` | user | empty, with a pending invite to "Reading Queue" |

Login flow:

1. Navigate to `http://127.0.0.1:$PORT/signin` (using the exact host printed by the script).
2. Enter email into `input[type='email']` and password into `input[type='password']`, then submit.
3. Wait for navigation to `/dashboard/bookmarks` and seeded bookmarks to appear.

Cookies are shared across ports on the same host, so another worktree's cookie will be rejected by this worktree's `BETTER_AUTH_SECRET` until you sign in again.

## 3. Optional bindings and env vars

- **D1 FTS5 & Queues & R2**: work locally out of the box inside `wrangler dev --local`.
- **Browser (`BROWSER` / external CDP)**: set `BROWSER_WEBSOCKET_URL` or `BROWSER_WEB_URL` (with optional `BROWSER_API_KEY` and `BROWSER_HEADERS`) to override Browser Run (`BROWSER`); skipped cleanly with HTTP fetch fallback when unbound or remote browsing is unavailable locally.
- **Inference (`AI` / `OPENAI_API_KEY`)**: set `OPENAI_API_KEY` (and optional `OPENAI_BASE_URL`) for OpenAI-compatible inference, or bind Workers AI (`AI`).
- **Vectorize (`VECTORIZE`)**: optional semantic/hybrid search binding.
- **Video downloader**: set `VIDEO_DOWNLOADER_URL` (and optional `VIDEO_DOWNLOADER_TOKEN`) to enable video downloads.
- **Email (`EMAIL` / `RESEND_API_KEY`)**: optional transactional email delivery.

## 4. Troubleshooting and running pieces by hand

- **Use `devenv shell --` for Node/pnpm/wrangler commands** and `pnpm --filter @liteuni/litekeep-seed run start` (not bare `tsx` CLI) when running the seeder directly.
- **Web UI changes**: rebuild `apps/web` (`devenv shell -- pnpm --filter @liteuni/litekeep-web run build`) so `apps/web/dist` served by the Worker's `ASSETS` binding updates.
- **Manual local migrations**: `devenv shell -- pnpm --filter @liteuni/litekeep-worker exec wrangler d1 migrations apply litekeep-db --local`.
- **Manual seeding**: start `wrangler dev` and run `LITEKEEP_URL=http://127.0.0.1:<port> devenv shell -- pnpm --filter @liteuni/litekeep-seed run start`.
- **Reset local state**: stop `wrangler dev`, remove `$TMPDIR/litekeep-state-<worktree>` (or your `--persist-to` / `.wrangler/state` directory), re-apply migrations, and re-run `tools/seed`.
- **Separate `$TMPDIR` logs per worktree**: include the worktree name in output paths and redirect with `>|` when `noclobber` is set.

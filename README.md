# LiteKeep

LiteKeep is a self-hostable read-it-later bookmarking app for saving links, notes, images, and PDFs with full-text search, highlights, lists, RSS feeds, rules, and optional AI tagging and summarization.

## Usage

### Docker Compose

Copy [docker/.env.sample](docker/.env.sample) to `docker/.env`, fill in `MEILI_MASTER_KEY` and `BETTER_AUTH_SECRET`, and start the stack:

```sh
cd docker
docker compose up -d
```

The web UI and API are then available on `http://localhost:3000`.

### CLI, MCP, and SDK

- `@liteuni/litekeep-cli` (`litekeep`) for terminal bookmark management
- `@liteuni/litekeep-mcp` (`litekeep-mcp`) for MCP-compatible AI assistants
- `@liteuni/litekeep-sdk` for TypeScript API integration

### Local Development

With [devenv](https://devenv.sh/) installed, start the local server, web UI, workers, and seeded data directory in one command:

```sh
devenv shell -- pnpm dev:worktree
```

## Credits

LiteKeep is forked from and inspired by [Karakeep](https://github.com/karakeep-app/karakeep), with thanks to its authors and contributors for their work on the original project.

## License

AGPL-3.0

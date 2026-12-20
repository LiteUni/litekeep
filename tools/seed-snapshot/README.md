# Seed Snapshots

Generates and applies the test data archives in `snapshots/` using `@liteuni/litekeep-sdk`.

## Commands

```sh
# Generate a snapshot from a local Docker build
devenv shell -- pnpm seed:snapshot

# Generate a snapshot from a released image (ghcr.io/liteuni/litekeep:<version>)
devenv shell -- pnpm seed:snapshot -- --release 0.36.0

# Apply the newest snapshot to data/
devenv shell -- pnpm seed:apply
devenv shell -- pnpm seed:apply -- --snapshot seed-data-v0.34.1.tar.gz --force
```

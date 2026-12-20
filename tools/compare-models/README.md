# Model Comparison Tool

Standalone CLI to blind-compare bookmark tagging output across AI models or against existing AI tags.

## Usage

Copy `tools/compare-models/.env.example` to `tools/compare-models/.env` and fill in your server URL, API key, and model names:

```sh
devenv shell -- pnpm --filter @liteuni/litekeep-compare-models run run
```

Or build the standalone bundle:

```sh
devenv shell -- pnpm --filter @liteuni/litekeep-compare-models run build
node tools/compare-models/dist/index.js
```

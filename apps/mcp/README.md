# LiteKeep MCP Server

MCP stdio server exposing LiteKeep bookmark, list, tag, highlight, asset, and feedback tools.

## Usage

Run via stdio with `LITEKEEP_API_ADDR` and `LITEKEEP_API_KEY`:

```json
{
  "mcpServers": {
    "litekeep": {
      "command": "pnpx",
      "args": ["@liteuni/litekeep-mcp"],
      "env": {
        "LITEKEEP_API_ADDR": "https://<YOUR_SERVER_ADDR>",
        "LITEKEEP_API_KEY": "<YOUR_TOKEN>",
        "LITEKEEP_CUSTOM_HEADERS": "{\"CF-Access-Client-Id\": \"...\"}"
      }
    }
  }
}
```

Tool definitions live under [src/tools/](src/tools/index.ts).

## License

AGPL-3.0

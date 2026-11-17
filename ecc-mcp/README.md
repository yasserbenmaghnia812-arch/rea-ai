# ECC Read-only MCP

A small Streamable HTTP MCP adapter for the public `affaan-m/ECC` repository.

## Endpoint

- MCP: `POST /mcp`
- Health: `GET /health`
- Authentication: `Authorization: Bearer <MCP_BEARER_TOKEN>`

## Tools

- `ecc_overview` — official README overview.
- `ecc_list_catalog` — list agents, skills, rules, commands, or MCP config entries.
- `ecc_search` — search repository paths.
- `ecc_read_file` — read files from approved read-only directories.
- `ecc_mcp_catalog` — list bundled MCP definitions without exposing secrets.

The service is read-only. It does not modify the ECC repository, install ECC, run arbitrary commands, or expose write tools.

## Render

Build command: `npm install --prefix ecc-mcp`

Start command: `node ecc-mcp/server.js`

Set `MCP_BEARER_TOKEN` to a long random secret in Render Environment. The service supports the standard MCP Streamable HTTP transport at `/mcp`.

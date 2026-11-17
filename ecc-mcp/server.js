import express from "express";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const app = express();
app.use(express.json({ limit: "1mb" }));

const PORT = Number(process.env.PORT || 3000);
const MCP_TOKEN = process.env.MCP_BEARER_TOKEN || "";
const OWNER = "affaan-m";
const REPO = "ECC";
const REF = "main";
const ALLOWED_ROOTS = ["agents/", "skills/", "rules/", "commands/", "docs/", "mcp-configs/", "README.md", "AGENTS.md"];
let treeCache = null;
let treeCacheAt = 0;

function authorized(req) {
  if (!MCP_TOKEN) return true;
  const value = req.headers.authorization || "";
  return value === `Bearer ${MCP_TOKEN}`;
}

async function github(path) {
  const url = `https://api.github.com/repos/${OWNER}/${REPO}/${path}`;
  const response = await fetch(url, {
    headers: {
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "ECC-Readonly-MCP"
    }
  });
  if (!response.ok) throw new Error(`GitHub API ${response.status}: ${await response.text()}`);
  return response.json();
}

async function getTree() {
  if (treeCache && Date.now() - treeCacheAt < 10 * 60 * 1000) return treeCache;
  const data = await github(`git/trees/${REF}?recursive=1`);
  if (data.truncated) throw new Error("ECC repository tree is truncated by GitHub; narrow the query.");
  treeCache = data.tree || [];
  treeCacheAt = Date.now();
  return treeCache;
}

function safePath(path) {
  if (typeof path !== "string" || path.length > 300 || path.includes("..") || path.startsWith("/")) return false;
  return ALLOWED_ROOTS.some(root => root.endsWith("/") ? path.startsWith(root) : path === root);
}

const tools = [
  {
    name: "ecc_overview",
    description: "Read the official ECC README overview, capabilities, supported harnesses, and installation notes.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }
  },
  {
    name: "ecc_list_catalog",
    description: "List official ECC agents, skills, rules, commands, or MCP configuration files.",
    inputSchema: {
      type: "object",
      properties: {
        category: { type: "string", enum: ["agents", "skills", "rules", "commands", "mcp-configs"] },
        limit: { type: "integer", minimum: 1, maximum: 100 }
      },
      required: ["category"],
      additionalProperties: false
    }
  },
  {
    name: "ecc_search",
    description: "Search file paths in the official ECC repository for agents, skills, rules, commands, and docs.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 120 },
        limit: { type: "integer", minimum: 1, maximum: 50 }
      },
      required: ["query"],
      additionalProperties: false
    }
  },
  {
    name: "ecc_read_file",
    description: "Read a text file from approved read-only directories in the official ECC repository.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string", minLength: 1, maxLength: 300 } },
      required: ["path"],
      additionalProperties: false
    }
  },
  {
    name: "ecc_mcp_catalog",
    description: "Read the official ECC bundled MCP server configuration catalog. Secrets are not included by this tool.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }
  }
];

async function callTool(name, args = {}) {
  if (name === "ecc_overview") {
    const data = await github("contents/README.md");
    const text = Buffer.from(data.content || "", "base64").toString("utf8");
    return text.slice(0, 18000);
  }
  if (name === "ecc_list_catalog") {
    const category = args.category;
    if (!["agents", "skills", "rules", "commands", "mcp-configs"].includes(category)) throw new Error("Unsupported catalog category.");
    const entries = await github(`contents/${category}`);
    return JSON.stringify(entries.map(item => ({ name: item.name, type: item.type, path: item.path, url: item.html_url } )).slice(0, Math.min(100, Math.max(1, args.limit || 50))), null, 2);
  }
  if (name === "ecc_search") {
    const query = String(args.query || "").toLowerCase();
    const limit = Math.min(50, Math.max(1, Number(args.limit || 20)));
    const tree = await getTree();
    const matches = tree
      .filter(item => item.type === "blob" && ALLOWED_ROOTS.some(root => root.endsWith("/") ? item.path.startsWith(root) : item.path === root))
      .filter(item => item.path.toLowerCase().includes(query))
      .slice(0, limit)
      .map(item => ({ path: item.path, url: `https://github.com/${OWNER}/${REPO}/blob/${REF}/${item.path}` }));
    return JSON.stringify(matches, null, 2);
  }
  if (name === "ecc_read_file") {
    const path = args.path;
    if (!safePath(path)) throw new Error("Path is outside the approved read-only ECC directories.");
    const data = await github(`contents/${path}`);
    if (data.type !== "file" || !data.content) throw new Error("The requested path is not a readable text file.");
    const content = Buffer.from(data.content, "base64").toString("utf8");
    return content.slice(0, 24000);
  }
  if (name === "ecc_mcp_catalog") {
    const data = await github("contents/mcp-configs/mcp-servers.json");
    const parsed = JSON.parse(Buffer.from(data.content || "", "base64").toString("utf8"));
    const servers = Object.entries(parsed.mcpServers || {}).map(([name, config]) => ({
      name,
      transport: config.type || "stdio",
      command: config.command || null,
      url: config.url || null,
      description: config.description || ""
    }));
    return JSON.stringify({ source: `https://github.com/${OWNER}/${REPO}/blob/${REF}/mcp-configs/mcp-servers.json`, servers }, null, 2);
  }
  throw new Error("Unknown tool.");
}

function makeServer() {
  const server = new Server(
    { name: "ecc-readonly-mcp", version: "1.0.0" },
    { capabilities: { tools: {} } }
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async request => {
    try {
      const result = await callTool(request.params.name, request.params.arguments || {});
      return { content: [{ type: "text", text: result }], isError: false };
    } catch (error) {
      return { content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }], isError: true };
    }
  });
  return server;
}

app.get("/health", (_req, res) => res.status(200).json({ ok: true, service: "ecc-readonly-mcp", source: `https://github.com/${OWNER}/${REPO}` }));
app.all("/mcp", async (req, res) => {
  if (!authorized(req)) return res.status(401).json({ error: "Unauthorized" });
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST for Streamable HTTP MCP requests." });
  const server = makeServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    if (!res.headersSent) res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`ECC read-only MCP listening on port ${PORT}`);
});

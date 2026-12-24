import * as crypto from "crypto";
import * as http from "http";
import { CoachExchangeHandler_handle, CoachExchangeHandler_isRequest } from "./coachExchangeHandler";
import { ICoachStore } from "./coachStore";
import { coachTools, CoachTools_run } from "./coachTools";

export interface ICoachServerOptions {
  store: ICoachStore;
  appKey: string;
  mcpKey: string;
}

interface IReply {
  status: number;
  body?: unknown;
}

const maxBodyBytes = 32 * 1024 * 1024;
const minKeyLength = 32;
const protocolVersions = ["2025-11-25", "2025-06-18", "2025-03-26"];

function isSameKey(given: string, expected: string): boolean {
  const hash = (value: string): Buffer => crypto.createHash("sha256").update(value).digest();
  return crypto.timingSafeEqual(hash(given), hash(expected));
}

function readBody(req: http.IncomingMessage): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= maxBodyBytes) {
        chunks.push(chunk);
      }
    });
    req.on("end", () => resolve(size <= maxBodyBytes ? Buffer.concat(chunks).toString("utf8") : undefined));
    req.on("error", reject);
  });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function handleMcp(store: ICoachStore, body: unknown): Promise<IReply> {
  const request = (typeof body === "object" && body != null ? body : {}) as {
    jsonrpc?: string;
    id?: number | string;
    method?: string;
    params?: Record<string, unknown>;
  };
  if (request.jsonrpc !== "2.0" || request.method == null) {
    return { status: 400, body: { error: "Invalid JSON-RPC request" } };
  }
  const reply = (result: unknown): IReply => ({ status: 200, body: { jsonrpc: "2.0", id: request.id, result } });
  if (request.id == null) {
    return { status: 202 };
  }
  switch (request.method) {
    case "initialize": {
      const wanted = String(request.params?.protocolVersion ?? "");
      return reply({
        protocolVersion: protocolVersions.includes(wanted) ? wanted : protocolVersions[0],
        capabilities: { tools: {} },
        serverInfo: { name: "liftosaur-fork", version: "1.0.0" },
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: coachTools });
    case "tools/call": {
      const name = String(request.params?.name ?? "");
      const args = (request.params?.arguments ?? {}) as Record<string, unknown>;
      const result = await CoachTools_run(store, name, args, Date.now());
      if (!result.success) {
        return reply({
          content: [{ type: "text", text: result.error }],
          structuredContent: { error: true, message: result.error },
          isError: true,
        });
      }
      const isText = typeof result.data === "string";
      return reply({
        content: [{ type: "text", text: isText ? result.data : JSON.stringify(result.data) }],
        structuredContent: isText ? { text: result.data } : result.data,
      });
    }
    default:
      return {
        status: 200,
        body: { jsonrpc: "2.0", id: request.id, error: { code: -32601, message: "Method not found" } },
      };
  }
}

async function route(options: ICoachServerOptions, req: http.IncomingMessage): Promise<IReply> {
  const path = (req.url ?? "").split("?")[0];
  if (path === "/health" && req.method === "GET") {
    return { status: 200, body: { ok: true } };
  }
  const isExchange = path === "/exchange";
  const isAllowed = isExchange
    ? isSameKey(req.headers.authorization ?? "", `Bearer ${options.appKey}`)
    : path.startsWith("/mcp/") && isSameKey(path.slice("/mcp/".length), options.mcpKey);
  if (!isAllowed) {
    return { status: 404, body: { error: "not_found" } };
  }
  if (req.method !== "POST") {
    return { status: 405 };
  }
  const text = await readBody(req);
  if (text == null) {
    return { status: 413, body: { error: "too_large" } };
  }
  const body = parseJson(text);
  if (!isExchange) {
    return handleMcp(options.store, body);
  }
  return CoachExchangeHandler_isRequest(body)
    ? { status: 200, body: CoachExchangeHandler_handle(options.store, body, Date.now()) }
    : { status: 400, body: { error: "invalid_request" } };
}

export function CoachServer_create(options: ICoachServerOptions): http.Server {
  if (options.appKey.length < minKeyLength || options.mcpKey.length < minKeyLength) {
    throw new Error(`COACH_APP_KEY and COACH_MCP_KEY need at least ${minKeyLength} characters`);
  }
  return http.createServer((req, res) => {
    route(options, req)
      .catch((e): IReply => {
        console.error("Request failed", e);
        return { status: 500, body: { error: "internal" } };
      })
      .then(({ status, body }) => {
        res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(body == null ? undefined : JSON.stringify(body));
      });
  });
}

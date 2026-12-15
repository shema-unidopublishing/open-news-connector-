/**
 * A compact, dependency-free MCP server for the Streamable HTTP transport,
 * stateless and JSON-only (no session, no server-initiated stream), which is
 * all a read-only connector needs. It keeps the deployed Worker around 40 KB.
 *
 * Spec: https://modelcontextprotocol.io/specification/2025-11-25
 * The test suite drives it with the official MCP TypeScript client to check
 * that it behaves the way Claude's and ChatGPT's connector clients expect.
 */

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const LATEST = SUPPORTED_PROTOCOL_VERSIONS[0];

export type JsonSchema = Record<string, unknown>;

export interface ToolResult {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  _meta?: Record<string, unknown>;
}

export interface ToolDefinition {
  name: string;
  title?: string;
  description: string;
  inputSchema: JsonSchema & { type: "object" };
  annotations?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
  /** Validate and normalize raw arguments; throw InvalidParams on bad input. */
  parse: (args: Record<string, unknown>) => unknown;
  handler: (args: never) => Promise<ToolResult>;
}

export interface ResourceDefinition {
  uri: string;
  name: string;
  title?: string;
  description?: string;
  mimeType: string;
  _meta?: Record<string, unknown>;
  read: () => Promise<string>;
}

export interface PromptDefinition {
  name: string;
  title?: string;
  description?: string;
  arguments?: Array<{ name: string; description?: string; required?: boolean }>;
  /** Build the messages for prompts/get from the (string) arguments the client sends. */
  get: (args: Record<string, string>) => Promise<{ description?: string; messages: Array<{ role: "user" | "assistant"; content: { type: "text"; text: string } }> }>;
}

export interface ServerInfo {
  name: string;
  title?: string;
  version: string;
  instructions?: string;
}

export class InvalidParams extends Error {}

const ERR = { parse: -32700, invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602, internal: -32603 } as const;

type JsonRpcRequest = { jsonrpc: "2.0"; id?: string | number | null; method: string; params?: Record<string, unknown> };
type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: string | number | null; result: unknown }
  | { jsonrpc: "2.0"; id: string | number | null; error: { code: number; message: string } };

export class McpHttpServer {
  private readonly tools = new Map<string, ToolDefinition>();
  private readonly resources = new Map<string, ResourceDefinition>();
  private readonly prompts = new Map<string, PromptDefinition>();

  constructor(private readonly info: ServerInfo) {}

  tool<A>(def: Omit<ToolDefinition, "parse" | "handler"> & { parse: (args: Record<string, unknown>) => A; handler: (args: A) => Promise<ToolResult> }) {
    this.tools.set(def.name, def as unknown as ToolDefinition);
    return this;
  }

  resource(def: ResourceDefinition) {
    this.resources.set(def.uri, def);
    return this;
  }

  prompt(def: PromptDefinition) {
    this.prompts.set(def.name, def);
    return this;
  }

  /** Handle one HTTP request to the MCP endpoint. */
  async handle(req: Request): Promise<Response> {
    if (req.method === "GET" || req.method === "DELETE") {
      // No server-initiated stream and no sessions in stateless mode.
      return new Response(null, { status: 405, headers: { allow: "POST" } });
    }
    if (req.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } });

    const version = req.headers.get("mcp-protocol-version");
    if (version && !SUPPORTED_PROTOCOL_VERSIONS.includes(version)) {
      return jsonResponse({ jsonrpc: "2.0", id: null, error: { code: ERR.invalidRequest, message: `Unsupported protocol version: ${version}` } }, 400);
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ jsonrpc: "2.0", id: null, error: { code: ERR.parse, message: "Parse error" } }, 400);
    }

    const batch = Array.isArray(body);
    const messages = (batch ? body : [body]) as unknown[];
    const responses: JsonRpcResponse[] = [];
    for (const msg of messages) {
      const res = await this.dispatch(msg);
      if (res) responses.push(res);
    }
    // Notifications and responses only: acknowledge with 202 and no body.
    if (responses.length === 0) return new Response(null, { status: 202 });
    return jsonResponse(batch ? responses : responses[0], 200);
  }

  private async dispatch(msg: unknown): Promise<JsonRpcResponse | undefined> {
    if (!msg || typeof msg !== "object" || (msg as JsonRpcRequest).jsonrpc !== "2.0") {
      return { jsonrpc: "2.0", id: null, error: { code: ERR.invalidRequest, message: "Invalid Request" } };
    }
    const m = msg as JsonRpcRequest;
    if (typeof m.method !== "string") return undefined; // a response from the client; nothing to do
    const isNotification = m.id === undefined;
    if (isNotification) return undefined;
    const id = m.id ?? null;
    try {
      return { jsonrpc: "2.0", id, result: await this.call(m.method, m.params ?? {}) };
    } catch (e) {
      if (e instanceof InvalidParams) return { jsonrpc: "2.0", id, error: { code: ERR.invalidParams, message: e.message } };
      if (e instanceof MethodNotFound) return { jsonrpc: "2.0", id, error: { code: ERR.methodNotFound, message: e.message } };
      console.error(JSON.stringify({ mcpError: (e as Error).message, method: m.method }));
      return { jsonrpc: "2.0", id, error: { code: ERR.internal, message: "Internal error" } };
    }
  }

  private async call(method: string, params: Record<string, unknown>): Promise<unknown> {
    switch (method) {
      case "initialize": {
        const requested = String(params.protocolVersion ?? "");
        return {
          protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : LATEST,
          capabilities: {
            tools: { listChanged: false },
            resources: { listChanged: false, subscribe: false },
            ...(this.prompts.size ? { prompts: { listChanged: false } } : {}),
          },
          serverInfo: { name: this.info.name, title: this.info.title, version: this.info.version },
          instructions: this.info.instructions,
        };
      }
      case "ping":
      case "logging/setLevel":
        return {};
      case "tools/list":
        return {
          tools: [...this.tools.values()].map(({ name, title, description, inputSchema, annotations, _meta }) => ({ name, title, description, inputSchema, annotations, _meta })),
        };
      case "tools/call": {
        const tool = this.tools.get(String(params.name));
        if (!tool) throw new InvalidParams(`Unknown tool: ${String(params.name)}`);
        const raw = (params.arguments ?? {}) as Record<string, unknown>;
        if (typeof raw !== "object" || Array.isArray(raw)) throw new InvalidParams("arguments must be an object");
        let args: unknown;
        try {
          args = tool.parse(raw);
        } catch (e) {
          // Bad arguments are reported as a tool error so the model can correct itself.
          return { content: [{ type: "text", text: `Invalid arguments: ${(e as Error).message}` }], isError: true };
        }
        return await tool.handler(args as never);
      }
      case "resources/list":
        return { resources: [...this.resources.values()].map(({ uri, name, title, description, mimeType, _meta }) => ({ uri, name, title, description, mimeType, _meta })) };
      case "prompts/list":
        return { prompts: [...this.prompts.values()].map(({ name, title, description, arguments: args }) => ({ name, title, description, arguments: args })) };
      case "prompts/get": {
        const prompt = this.prompts.get(String(params.name));
        if (!prompt) throw new InvalidParams(`Unknown prompt: ${String(params.name)}`);
        const raw = (params.arguments ?? {}) as Record<string, unknown>;
        const args: Record<string, string> = {};
        for (const a of prompt.arguments ?? []) {
          const v = raw[a.name];
          if (v === undefined || v === null || v === "") {
            if (a.required) throw new InvalidParams(`${a.name} is required`);
            continue;
          }
          args[a.name] = String(v).slice(0, 200);
        }
        return await prompt.get(args);
      }
      case "resources/templates/list":
        return { resourceTemplates: [] };
      case "resources/read": {
        const res = this.resources.get(String(params.uri));
        if (!res) throw new InvalidParams(`Unknown resource: ${String(params.uri)}`);
        return { contents: [{ uri: res.uri, mimeType: res.mimeType, text: await res.read(), _meta: res._meta }] };
      }
      default:
        throw new MethodNotFound(`Method not found: ${method}`);
    }
  }
}

class MethodNotFound extends Error {}

function jsonResponse(data: unknown, status: number): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

/* Small argument helpers for tool parse functions. */

export function optString(args: Record<string, unknown>, key: string, max: number): string | undefined {
  const v = args[key];
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new InvalidParams(`${key} must be a string`);
  if (v.length > max) throw new InvalidParams(`${key} must be at most ${max} characters`);
  return v;
}

export function reqString(args: Record<string, unknown>, key: string, max: number): string {
  const v = optString(args, key, max);
  if (v === undefined) throw new InvalidParams(`${key} is required`);
  return v;
}

export function optInt(args: Record<string, unknown>, key: string, min: number, max: number, fallback: number): number {
  const v = args[key];
  if (v === undefined || v === null) return fallback;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new InvalidParams(`${key} must be a whole number from ${min} to ${max}`);
  return v;
}

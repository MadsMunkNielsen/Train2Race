import type { FetchFn } from '../garmin/oauth.js';

// Minimal Model Context Protocol client over Streamable HTTP: JSON-RPC 2.0
// POSTs, responses as plain JSON or as a server-sent-event stream, and the
// Mcp-Session-Id header carried between calls.

export const MCP_PROTOCOL_VERSION = '2025-06-18';

export class McpAuthError extends Error {}

export class McpError extends Error {
  constructor(
    message: string,
    public data?: unknown,
  ) {
    super(message);
  }
}

interface RpcMessage {
  jsonrpc: '2.0';
  id?: number;
  result?: any;
  error?: { code: number; message: string; data?: unknown };
}

/** Parses an SSE body into the JSON-RPC messages it carries. */
export function parseSse(text: string): RpcMessage[] {
  const out: RpcMessage[] = [];
  for (const event of text.split(/\r?\n\r?\n/)) {
    const data = event
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trimStart())
      .join('\n');
    if (!data) continue;
    try {
      out.push(JSON.parse(data));
    } catch {
      // ignore keep-alives and partial events
    }
  }
  return out;
}

export class McpClient {
  private sessionId?: string;
  private nextId = 1;
  private ready = false;

  constructor(
    private url: string,
    private accessToken: string,
    private fetchFn: FetchFn,
    private clientName = 'Train2Race',
  ) {}

  private headers(): Record<string, string> {
    const h: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${this.accessToken}`,
      'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
    };
    if (this.sessionId) h['Mcp-Session-Id'] = this.sessionId;
    return h;
  }

  private async post(body: object): Promise<Response> {
    const res = await this.fetchFn(this.url, { method: 'POST', headers: this.headers(), body: JSON.stringify(body) });
    if (res.status === 401) throw new McpAuthError('COROS access token rejected');
    const sid = res.headers.get('mcp-session-id');
    if (sid) this.sessionId = sid;
    return res;
  }

  private async rpc(method: string, params: object): Promise<any> {
    const id = this.nextId++;
    const res = await this.post({ jsonrpc: '2.0', id, method, params });
    if (!res.ok) throw new McpError(`COROS ${method} failed (${res.status})`);
    const type = res.headers.get('content-type') ?? '';
    const messages: RpcMessage[] = type.includes('text/event-stream') ? parseSse(await res.text()) : [(await res.json()) as RpcMessage];
    const msg = messages.find((m) => m.id === id) ?? messages[messages.length - 1];
    if (!msg) throw new McpError(`COROS ${method}: empty response`);
    if (msg.error) throw new McpError(msg.error.message, msg.error.data);
    return msg.result;
  }

  async initialize(): Promise<void> {
    if (this.ready) return;
    await this.rpc('initialize', {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: this.clientName, version: '0.1.0' },
    });
    await this.post({ jsonrpc: '2.0', method: 'notifications/initialized' });
    this.ready = true;
  }

  async listTools(): Promise<{ name: string; description?: string; inputSchema?: unknown; outputSchema?: unknown }[]> {
    await this.initialize();
    const r = await this.rpc('tools/list', {});
    return r?.tools ?? [];
  }

  /** Calls a tool and returns its structured result (or the JSON in its text content). */
  async callTool(name: string, args: object): Promise<any> {
    await this.initialize();
    const r = await this.rpc('tools/call', { name, arguments: args });
    const text = (r?.content ?? [])
      .filter((c: { type: string }) => c.type === 'text')
      .map((c: { text: string }) => c.text)
      .join('\n');
    if (r?.isError) throw new McpError(`COROS ${name}: ${text || 'tool error'}`);
    if (r?.structuredContent !== undefined) return r.structuredContent;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
}

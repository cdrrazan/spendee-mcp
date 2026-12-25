/** MCP over HTTP, for clients that connect by URL. */

import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer as createHttpServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

/** Largest accepted request. */
const MAX_BODY_BYTES = 1_000_000;

/** Hashes a value, so that secrets of any length can be compared in constant time. */
const digest = (value: string) => createHash('sha256').update(value).digest();

/** Whether a browser page comes from this computer. */
const isLoopbackOrigin = (origin: string) =>
  URL.canParse(origin) && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname);

/** Where to listen, and who may connect. */
export interface HttpOptions {
  host: string;
  port: number;
  /** Every request must carry this bearer token. */
  token: string;
  allowedOrigins?: string[];
}

/** Serves MCP over stateless Streamable HTTP at /mcp. */
export async function serveHttp(
  createServer: () => McpServer,
  options: HttpOptions,
): Promise<{ server: Server; url: string }> {
  const expected = digest(`Bearer ${options.token}`);
  const server = createHttpServer(async (req, res) => {
    const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    };
    try {
      const path = (req.url ?? '/').split('?')[0];
      if (path === '/health') return reply(200, { status: 'ok' });
      if (path !== '/mcp') return reply(404, { error: 'Not found' });
      const { origin } = req.headers;
      if (origin && !isLoopbackOrigin(origin) && !options.allowedOrigins?.includes(origin)) {
        return reply(403, { error: 'Origin not allowed' });
      }
      if (!timingSafeEqual(digest(req.headers.authorization ?? ''), expected)) {
        return reply(401, { error: 'Unauthorized' }, { 'WWW-Authenticate': 'Bearer' });
      }
      if (req.method !== 'POST') return reply(405, { error: 'Use POST' }, { Allow: 'POST' });

      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          return reply(413, { error: 'Request too large' }, { Connection: 'close' });
        }
        chunks.push(chunk);
      }
      let body: unknown;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return reply(400, { error: 'Invalid JSON' });
      }

      const mcp = createServer();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => {
        void transport.close();
        void mcp.close();
      });
      await mcp.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (error) {
      console.error(error);
      if (!res.headersSent) reply(500, { error: 'Internal error' });
      else res.end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host, resolve);
  });
  const { port } = server.address() as AddressInfo;
  const host = options.host.includes(':') ? `[${options.host}]` : options.host;
  return { server, url: `http://${host}:${port}/mcp` };
}

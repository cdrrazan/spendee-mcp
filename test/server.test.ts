import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { SpendeeClient } from '../src/client.js';
import { serveHttp } from '../src/http.js';
import { createServer } from '../src/server.js';
import { SpendeeService } from '../src/service.js';
import { backend, NOW, testConfig } from './fake.js';

const newClient = () => new Client({ name: 'test', version: '1' });

function newService(allowWrites = false, api = backend()) {
  const config = testConfig({ allowWrites });
  return new SpendeeService(new SpendeeClient(config, api.fetch), config, () => NOW);
}

async function connect(service: SpendeeService) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = newClient();
  await Promise.all([createServer(service).connect(a), client.connect(b)]);
  const call = async (name: string, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text: string }[])[0]?.text ?? '';
    return { error: Boolean(result.isError), text, data: result.isError ? null : JSON.parse(text) };
  };
  return { client, call };
}

describe('MCP server', () => {
  it('offers only read tools by default', async () => {
    const { client, call } = await connect(newService());
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(7);
    expect(tools.every((tool) => tool.annotations?.readOnlyHint)).toBe(true);
    expect((await call('spendee_create_wallet', { name: 'x', currency: 'EUR' })).error).toBe(true);
  });

  it('every read tool answers', async () => {
    const { client, call } = await connect(newService());
    for (const { name } of (await client.listTools()).tools) {
      expect(await call(name), name).toMatchObject({ error: false });
    }
    expect((await call('spendee_search_transactions', { text: 'espresso' })).data.total).toBe(1);
  });

  it('creates records when writes are allowed, and honours dry_run', async () => {
    const api = backend();
    const { client, call } = await connect(newService(true, api));
    expect((await client.listTools()).tools).toHaveLength(11);
    const args = { amount: 3, category: 'Coffee', wallet: 'Cash' };
    const dry = await call('spendee_create_transaction', { ...args, dry_run: true });
    expect(dry.data).toMatchObject({ saved: false, dry_run: { amount: -3 } });
    expect(api.paths()).not.toContain('v1.5/wallet-create-transaction');
    const real = await call('spendee_create_transaction', args);
    expect(real.data).toMatchObject({ saved: true, id: 500 });
  });

  it('returns errors that the assistant can act on', async () => {
    const { call } = await connect(newService());
    const result = await call('spendee_search_transactions', { wallet: 'nope' });
    expect(result).toMatchObject({ error: true });
    expect(result.text).toContain('Available: Cash');
  });

  it('has a monthly review prompt', async () => {
    const { client } = await connect(newService());
    const prompt = await client.getPrompt({
      name: 'monthly_review',
      arguments: { month: '2026-02' },
    });
    expect(JSON.stringify(prompt.messages)).toContain('2026-02');
  });
});

describe('HTTP', () => {
  it('serves clients that have the token and refuses the rest', async () => {
    const token = 'a-long-enough-token';
    const service = newService();
    const { server, url } = await serveHttp(() => createServer(service), {
      host: '127.0.0.1',
      port: 0,
      token,
    });
    try {
      const post = (headers: Record<string, string>, body = '{}') =>
        fetch(url, { method: 'POST', headers, body });
      const auth = { Authorization: `Bearer ${token}` };
      expect((await post({})).status).toBe(401);
      expect((await post({ Authorization: 'Bearer wrong' })).status).toBe(401);
      expect((await post({ ...auth, Origin: 'https://evil.example' })).status).toBe(403);
      expect((await post(auth, 'not json')).status).toBe(400);
      expect((await post(auth, 'x'.repeat(1_000_001))).status).toBe(413);
      expect((await fetch(url, { headers: auth })).status).toBe(405);
      expect((await fetch(url.replace('/mcp', '/health'))).status).toBe(200);

      const client = newClient();
      await client.connect(
        new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: auth } }),
      );
      expect((await client.listTools()).tools).toHaveLength(7);
      const result = await client.callTool({ name: 'spendee_list_wallets', arguments: {} });
      expect(JSON.stringify(result.content)).toContain('Savings');
      await client.close();
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});

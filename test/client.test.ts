import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SpendeeClient } from '../src/client.js';
import { loadConfig, readCredentials, saveCredentials } from '../src/config.js';
import { backend, testConfig } from './fake.js';

const noSleep = async () => {};
const dirs: string[] = [];
const tempPath = () => {
  const dir = mkdtempSync(join(tmpdir(), 'spendee-test-'));
  dirs.push(dir);
  return join(dir, 'nested', 'credentials.json');
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true });
});

describe('sign-in', () => {
  it('signs in once for parallel calls and sends the session headers', async () => {
    const api = backend();
    const client = new SpendeeClient(testConfig(), api.fetch);
    await Promise.all([client.wallets(), client.categories(), client.profile()]);
    expect(api.paths().slice(0, 3)).toEqual([
      'v1/accounts:signInWithPassword',
      'v1/token',
      'v3/auth/login',
    ]);
    expect(api.calls).toHaveLength(6);
    expect(api.calls[4]?.headers).toMatchObject({
      Authorization: 'Bearer access-1',
      'Device-Uuid': 'device-1',
    });
  });

  it('explains wrong and missing credentials without leaking them', async () => {
    const api = backend();
    const wrong = new SpendeeClient(testConfig({ password: 'hunter2' }), api.fetch);
    const error = await wrong.wallets().catch((e) => e);
    expect(error.message).toBe('Spendee rejected the email or password.');
    expect(error.message).not.toContain('hunter2');
    const none = new SpendeeClient(testConfig({ email: undefined, password: undefined }));
    await expect(none.wallets()).rejects.toThrow('Not signed in');
    const half = new SpendeeClient(testConfig({ password: undefined }));
    await expect(half.wallets()).rejects.toThrow('Set both');
  });

  it('saves a rotated refresh token', async () => {
    const credentialsPath = tempPath();
    saveCredentials(credentialsPath, { email: 'a@b.c', refreshToken: 'old' });
    const api = backend({
      override: ({ path }) =>
        path === 'v1/token'
          ? Response.json({ access_token: 'access-1', refresh_token: 'new', expires_in: '3600' })
          : undefined,
    });
    const config = testConfig({ email: undefined, password: undefined, credentialsPath });
    await new SpendeeClient(config, api.fetch).wallets();
    expect(readCredentials(credentialsPath)).toEqual({ email: 'a@b.c', refreshToken: 'new' });
    if (process.platform !== 'win32') expect(statSync(credentialsPath).mode & 0o777).toBe(0o600);
    expect(readFileSync(credentialsPath, 'utf8')).not.toContain('password');
  });

  // The second form is what api.spendee.com really sends, recorded in December 2026.
  const refusals = {
    'HTTP 401': () => Response.json({}, { status: 401 }),
    'HTTP 200': () =>
      Response.json({
        status: 'ERROR',
        error: { code: 5, message: 'Not found' },
        version: 'v1.0',
        service: 'api.unauthorized',
        result: null,
      }),
  };
  for (const [name, refuse] of Object.entries(refusals)) {
    it(`signs in again once when a session is refused with ${name}`, async () => {
      let count = 0;
      const api = (limit: number) =>
        backend({
          override: ({ path }) =>
            path === 'v1/wallet-get-all' && count++ < limit ? refuse() : undefined,
        });
      const once = api(1);
      await expect(new SpendeeClient(testConfig(), once.fetch).wallets()).resolves.toHaveLength(5);
      expect(once.paths().filter((path) => path === 'v1/token')).toHaveLength(2);

      count = 0;
      const always = api(99);
      await expect(new SpendeeClient(testConfig(), always.fetch).wallets()).rejects.toThrow(
        'refused the session',
      );
      expect(count).toBe(2);
    });
  }
});

describe('requests', () => {
  it('retries reads', async () => {
    let failures = 0;
    const api = backend({
      override: ({ path }) => {
        if (path !== 'v1/wallet-get-all') return undefined;
        failures++;
        if (failures === 1) return Response.json({}, { status: 503 });
        if (failures === 2) throw new TypeError('fetch failed');
        return undefined;
      },
    });
    const client = new SpendeeClient(testConfig(), api.fetch, noSleep);
    await expect(client.wallets()).resolves.toHaveLength(5);
  });

  it('never retries writes, and says that the outcome is unknown', async () => {
    let attempts = 0;
    const api = backend({
      override: ({ path }) => {
        if (path !== 'v1.5/wallet-create-transaction') return undefined;
        attempts++;
        throw new TypeError('fetch failed', { cause: new Error('socket hang up') });
      },
    });
    const client = new SpendeeClient(testConfig(), api.fetch, noSleep);
    await expect(client.createTransaction({})).rejects.toThrow('may or may not');
    expect(attempts).toBe(1);
  });

  it('reads every page, even when the server caps pages or ignores the offset', async () => {
    const capped = new SpendeeClient(testConfig(), backend({ pageCap: 3 }).fetch);
    expect(await capped.transactions()).toHaveLength(8);
    const same = backend({
      override: ({ path }) =>
        path === 'v1.8/wallet-get-transactions' ? Response.json([{ id: 1 }, { id: 2 }]) : undefined,
    });
    expect(await new SpendeeClient(testConfig(), same.fetch).transactions()).toHaveLength(2);
  });

  it('reports errors sent with HTTP 200, and changed formats', async () => {
    const reply = (body: unknown) =>
      new SpendeeClient(
        testConfig(),
        backend({
          override: ({ path }) => (path === 'v1/wallet-get-all' ? Response.json(body) : undefined),
        }).fetch,
      ).wallets();
    await expect(
      reply({ service: 'x', status: 'ERROR', error: { message: 'Wallet locked' } }),
    ).rejects.toThrow('Wallet locked');
    await expect(reply({ service: 'x', status: 'SUCCESS', result: 'hi' })).rejects.toThrow(
      'unexpected format',
    );
  });
});

describe('config', () => {
  it('treats blanks and unexpanded templates as unset', () => {
    const config = loadConfig({
      SPENDEE_EMAIL: '',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: this is what some hosts pass
      SPENDEE_PASSWORD: '${user_config.password}',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: this is what some hosts pass
      SPENDEE_ALLOW_WRITES: '${user_config.allow_writes}',
    });
    expect(config).toMatchObject({ email: undefined, password: undefined, allowWrites: false });
  });

  it('rejects unsafe or invalid values', () => {
    expect(() => loadConfig({ SPENDEE_API_URL: 'http://evil.example' })).toThrow('https');
    expect(() => loadConfig({ SPENDEE_TIMEZONE: 'Mars/Base' })).toThrow('time zone');
    expect(() => loadConfig({ SPENDEE_TIMEOUT_MS: 'soon' })).toThrow('positive');
  });
});

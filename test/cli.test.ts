import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { instructions, launchConfig, writeConfig } from '../src/setup.js';
import { clean, money, splitArgs } from '../src/terminal.js';

// These tests run the built bundle, exactly as users get it. Run "npm run build" first.
const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const PRELOAD = pathToFileURL(fileURLToPath(new URL('./preload.mjs', import.meta.url))).href;

let dir: string;
beforeAll(() => {
  if (!existsSync(CLI)) throw new Error('Run "npm run build" before the tests.');
  dir = mkdtempSync(join(tmpdir(), 'spendee-cli-'));
});
afterAll(() => rmSync(dir, { recursive: true }));

const env = (extra: Record<string, string> = {}) => ({
  ...(process.env as Record<string, string>),
  SPENDEE_CONFIG_DIR: dir,
  SPENDEE_TIMEZONE: 'Europe/Prague',
  SPENDEE_EMAIL: 'fry@planetexpress.com',
  SPENDEE_PASSWORD: 'secret',
  ...extra,
});

function run(args: string[], input = '', extra?: Record<string, string>) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
    const child = spawn(process.execPath, ['--import', PRELOAD, CLI, ...args], { env: env(extra) });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(input);
  });
}

describe('spendee command', () => {
  it('prints tables and JSON, without terminal escapes from notes', async () => {
    const tx = await run(['tx', '-q', 'espresso']);
    expect(tx.stdout).toMatch(/2026-03-02 10:00 +-0\.20 EUR +Coffee +Cash +Espresso/);
    expect(tx.stdout).not.toContain('\u001b');
    const wallets = await run(['wallets', '--json']);
    expect(JSON.parse(wallets.stdout)).toHaveLength(4);
  });

  it('covers the other reads', async () => {
    for (const args of [
      ['categories'],
      ['summary', '--from', '2026-02-01', '--to', '2026-03-31', '--by', 'month'],
      ['budgets'],
      ['recurring'],
      ['doctor'],
      ['help'],
    ]) {
      const result = await run(args);
      expect(result, args.join(' ')).toMatchObject({ code: 0 });
      expect(result.stdout).not.toBe('');
    }
  });

  it('asks before saving', async () => {
    const args = ['add', '4.50', 'Coffee', 'Flat', 'white', '-w', 'Cash'];
    expect(await run(args, 'y\n')).toMatchObject({ code: 0, stdout: 'Saved.\n' });
    const refused = await run(args, 'n\n');
    expect(refused).toMatchObject({ code: 1, stdout: '' });
    expect(refused.stderr).toContain('Nothing was saved');
    expect(await run(args)).toMatchObject({ code: 1, stdout: '' });
    expect(await run([...args, '--yes'])).toMatchObject({ code: 0, stdout: 'Saved.\n' });
  });

  it('runs commands in the shell and survives mistakes', async () => {
    const result = await run(['shell'], 'nonsense\nadd 2 "Coffee" -w Cash\ny\nwallets\nexit\n');
    expect(result.code).toBe(0);
    expect(result.stderr).toContain('Unknown command "nonsense"');
    expect(result.stdout).toContain('Saved.');
    expect(result.stdout).toContain('Savings');
  });

  it('signs in, saves only a session, and signs out', async () => {
    const blank = { SPENDEE_EMAIL: '', SPENDEE_PASSWORD: '' };
    expect((await run(['wallets'], '', blank)).stderr).toContain('Not signed in');
    const wrong = await run(['login'], 'fry@planetexpress.com\nwrong\n', blank);
    expect(wrong.code).toBe(1);
    const login = await run(['login'], 'fry@planetexpress.com\nsecret\n', blank);
    expect(login).toMatchObject({ code: 0, stdout: 'Signed in as fry@planetexpress.com.\n' });
    expect(readFileSync(join(dir, 'credentials.json'), 'utf8')).not.toContain('secret');
    expect((await run(['wallets'], '', blank)).code).toBe(0);
    expect((await run(['logout'], '', blank)).code).toBe(0);
    expect((await run(['wallets'], '', blank)).code).toBe(1);
  });

  it('knows its version without carrying the rest of package.json', async () => {
    const { version } = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    );
    expect((await run(['version'])).stdout).toBe(`${version}\n`);
    expect(readFileSync(CLI, 'utf8')).not.toContain('devDependencies');
  });

  it('rejects bad options', async () => {
    for (const args of [['tx', '--nope'], ['tx', '-n', 'x'], ['summary', '--by', 'mood'], ['zz']]) {
      expect(await run(args)).toMatchObject({ code: 1, stdout: '' });
    }
  });

  it('serves MCP over stdio when started without arguments', async () => {
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ['--import', PRELOAD, CLI],
        env: env({ SPENDEE_ALLOW_WRITES: 'true' }),
        stderr: 'ignore',
      }),
    );
    expect((await client.listTools()).tools).toHaveLength(11);
    const result = await client.callTool({ name: 'spendee_summarize', arguments: {} });
    expect(result.isError).toBeFalsy();
    await client.close();
  });
});

describe('client setup', () => {
  it('keeps the rest of an existing config and backs it up', () => {
    const path = join(dir, 'client', 'config.json');
    const launch = launchConfig({ allowWrites: false });
    expect(writeConfig(path, launch).backup).toBeUndefined();
    writeFileSync(path, JSON.stringify({ theme: 'dark', mcpServers: { other: { command: 'x' } } }));
    expect(writeConfig(path, launch).backup).toBeDefined();
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({
      theme: 'dark',
      mcpServers: { other: { command: 'x' }, spendee: launch },
    });
    expect(readdirSync(join(dir, 'client'))).toHaveLength(2);
  });

  it('does not touch a config that it cannot read', () => {
    const path = join(dir, 'broken.json');
    writeFileSync(path, '{ // comment\n}');
    expect(() => writeConfig(path, launchConfig({ allowWrites: false }))).toThrow('by hand');
    expect(readFileSync(path, 'utf8')).toBe('{ // comment\n}');
  });

  it('prints commands for the other clients', () => {
    const launch = launchConfig({ allowWrites: true });
    expect(instructions('claude-code', launch)).toBe(
      'claude mcp add spendee --scope user --env SPENDEE_ALLOW_WRITES=true -- npx -y spendee-mcp serve',
    );
  });
});

describe('terminal helpers', () => {
  it('splits like a shell', () => {
    expect(splitArgs(`add 5 "Eating out" 'it''s' a\\ b ""`)).toEqual([
      'add',
      '5',
      'Eating out',
      'its',
      'a b',
      '',
    ]);
    expect(() => splitArgs('"open')).toThrow('Missing closing');
  });

  it('formats money and strips control characters', () => {
    expect(money(-1234.5, 'EUR')).toBe('-1,234.50 EUR');
    expect(money(1500, 'JPY')).toBe('1,500 JPY');
    expect(clean('a\u001b[2Jb\nc')).toBe('a[2Jb c');
  });
});

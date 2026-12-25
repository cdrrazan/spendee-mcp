/** Adds the server to MCP clients. */

import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { SpendeeError } from './errors.js';

/** Clients that `spendee setup` knows. */
export const CLIENTS = ['claude-code', 'claude-desktop', 'cursor', 'vscode', 'codex'] as const;
/** One of {@link CLIENTS}. */
export type ClientName = (typeof CLIENTS)[number];

/** How a client starts the server. */
interface Launch {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

/** Describes how to start the server: from npm, or from a local file. */
export function launchConfig(options: { local?: string; allowWrites: boolean }): Launch {
  return {
    ...(options.local
      ? { command: process.execPath, args: [options.local, 'serve'] }
      : { command: 'npx', args: ['-y', 'spendee-mcp', 'serve'] }),
    ...(options.allowWrites ? { env: { SPENDEE_ALLOW_WRITES: 'true' } } : {}),
  };
}

/** The JSON file that lists MCP servers, for clients that have one we can edit. */
export function configFile(
  client: ClientName,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (client === 'cursor') return join(homedir(), '.cursor', 'mcp.json');
  if (client !== 'claude-desktop') return undefined;
  const base =
    platform === 'darwin'
      ? join(homedir(), 'Library', 'Application Support')
      : platform === 'win32'
        ? (env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'))
        : (env.XDG_CONFIG_HOME ?? join(homedir(), '.config'));
  return join(base, 'Claude', 'claude_desktop_config.json');
}

/** Quotes an argument for a POSIX shell. */
const quote = (text: string) =>
  /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`;

/** The command or JSON that adds the server to a client. */
export function instructions(client: ClientName, launch: Launch): string {
  const command = [launch.command, ...launch.args].map(quote).join(' ');
  const env = Object.entries(launch.env ?? {}).map(([key, value]) => `--env ${key}=${value} `);
  switch (client) {
    case 'claude-code':
      return `claude mcp add spendee --scope user ${env.join('')}-- ${command}`;
    case 'codex':
      return `codex mcp add spendee ${env.join('')}-- ${command}`;
    case 'vscode':
      return `code --add-mcp ${quote(JSON.stringify({ name: 'spendee', ...launch }))}`;
    default:
      return JSON.stringify({ mcpServers: { spendee: launch } }, null, 2);
  }
}

/** Adds the server to a JSON config, keeping everything else and a backup of the old file. */
export function writeConfig(path: string, launch: Launch): { backup?: string } {
  let text: string | undefined;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  let config: Record<string, unknown> = {};
  if (text?.trim()) {
    try {
      config = JSON.parse(text);
    } catch {
      throw new SpendeeError(`${path} is not plain JSON. Add the server to it by hand.`);
    }
  }
  const isRecord = (value: unknown) =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
  if (!isRecord(config) || (config.mcpServers !== undefined && !isRecord(config.mcpServers))) {
    throw new SpendeeError(`${path} has an unexpected format. Add the server to it by hand.`);
  }
  config.mcpServers = { ...(config.mcpServers as object | undefined), spendee: launch };

  let backup: string | undefined;
  mkdirSync(dirname(path), { recursive: true });
  if (text !== undefined) {
    backup = `${path}.backup-${Date.now()}`;
    copyFileSync(path, backup);
  }
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, path);
  return { backup };
}

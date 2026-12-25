/** Settings from environment variables, and the saved session on disk. */

import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { SpendeeError } from './errors.js';

/**
 * Spendee's public Firebase web key. It identifies the app, it is not a secret:
 * every visitor of the Spendee web app receives it.
 */
const FIREBASE_WEB_KEY = 'AIzaSyCCJPDxVNVFEARQ-LxH7q2aZtdQJGGFO84';

/** Settings of one run. See the README for the variable behind each one. */
export interface Config {
  email?: string;
  password?: string;
  refreshToken?: string;
  apiUrl: string;
  firebaseKey: string;
  timezone: string;
  defaultWallet?: string;
  allowWrites: boolean;
  timeoutMs: number;
  credentialsPath: string;
}

/** Content of `credentials.json`. It never holds the password. */
export interface StoredCredentials {
  email?: string;
  refreshToken: string;
}

/** The shape of `process.env`, so that tests can pass their own. */
type Env = Record<string, string | undefined>;

/** Reads a variable, treating blanks and unexpanded `${...}` templates from MCP hosts as unset. */
export function readEnv(env: Env, name: string): string | undefined {
  const value = env[name]?.trim();
  return !value || /^\$\{.*\}$/.test(value) ? undefined : value;
}

/** The folder for `credentials.json`, following the convention of the platform. */
function configDir(env: Env): string {
  const explicit = readEnv(env, 'SPENDEE_CONFIG_DIR');
  if (explicit) return explicit;
  const base =
    readEnv(env, 'XDG_CONFIG_HOME') ??
    (process.platform === 'win32' ? readEnv(env, 'APPDATA') : undefined) ??
    join(homedir(), '.config');
  return join(base, 'spendee-mcp');
}

/**
 * Checks the API address. Plain HTTP is allowed only on this computer, because requests carry a
 * token.
 */
function parseApiUrl(raw: string): string {
  if (!URL.canParse(raw)) throw new SpendeeError(`SPENDEE_API_URL is not a valid URL: ${raw}`);
  const url = new URL(raw);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !loopback) {
    throw new SpendeeError('SPENDEE_API_URL must use https.');
  }
  return url.href.replace(/\/+$/, '');
}

/**
 * Reads and checks all settings.
 *
 * @throws {SpendeeError} When a value is not usable.
 */
export function loadConfig(env: Env = process.env): Config {
  const timezone =
    readEnv(env, 'SPENDEE_TIMEZONE') ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  } catch {
    throw new SpendeeError(
      `SPENDEE_TIMEZONE is not an IANA time zone: ${timezone} (example: Europe/Prague)`,
    );
  }
  const timeoutMs = Number(readEnv(env, 'SPENDEE_TIMEOUT_MS') ?? 30_000);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new SpendeeError('SPENDEE_TIMEOUT_MS must be a positive number.');
  }
  return {
    email: readEnv(env, 'SPENDEE_EMAIL'),
    // Read raw: leading or trailing spaces can be part of a password.
    password: readEnv(env, 'SPENDEE_PASSWORD') ? env.SPENDEE_PASSWORD : undefined,
    refreshToken: readEnv(env, 'SPENDEE_REFRESH_TOKEN'),
    apiUrl: parseApiUrl(readEnv(env, 'SPENDEE_API_URL') ?? 'https://api.spendee.com'),
    firebaseKey: readEnv(env, 'SPENDEE_FIREBASE_KEY') ?? FIREBASE_WEB_KEY,
    timezone,
    defaultWallet: readEnv(env, 'SPENDEE_DEFAULT_WALLET'),
    allowWrites: /^(1|true|yes|on)$/i.test(readEnv(env, 'SPENDEE_ALLOW_WRITES') ?? ''),
    timeoutMs,
    credentialsPath: join(configDir(env), 'credentials.json'),
  };
}

/**
 * Reads the saved session, or undefined when there is none.
 *
 * @throws {SpendeeError} When the file exists but cannot be used.
 */
export function readCredentials(path: string): StoredCredentials | undefined {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new SpendeeError(`Cannot read ${path}: ${(error as Error).message}`);
  }
  try {
    const data = JSON.parse(text) as StoredCredentials;
    if (typeof data?.refreshToken === 'string') return data;
  } catch {
    // Reported below, together with a file of the wrong shape.
  }
  throw new SpendeeError(`${path} is damaged. Run "spendee login" again.`);
}

/**
 * Saves the session so that only the current user can read it. The file is replaced in one step, so
 * an interrupted write cannot damage it.
 */
export function saveCredentials(path: string, credentials: StoredCredentials): void {
  mkdirSync(join(path, '..'), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(credentials, null, 2)}\n`, { mode: 0o600 });
  chmodSync(temporary, 0o600);
  renameSync(temporary, path);
}

/** Removes the saved session, if there is one. */
export function deleteCredentials(path: string): void {
  rmSync(path, { force: true });
}

/**
 * Client for the private API of the Spendee web app: sign-in, requests, retries and reply formats.
 *
 * The endpoints are not documented by Spendee. They come from https://github.com/dionysio/spendee.
 * Interfaces that start with `Raw` list only the fields that this project reads.
 */

import { type Config, readCredentials, saveCredentials } from './config.js';
import { AuthError, SpendeeError } from './errors.js';

/** Identifier of a record. Older records have numbers, and newer ones can have strings. */
export type Id = number | string;

/** A wallet, as the API returns it. */
export interface RawWallet {
  id: Id;
  uuid?: string;
  name: string;
  balance: number | string;
  currency: string;
  status?: string;
  type?: string;
  is_visible?: boolean;
  is_my?: boolean;
  order?: number;
  bank?: unknown;
}

/** A category, as the API returns it. The type is `expense` or `income`. */
export interface RawCategory {
  id: Id;
  name: string;
  type: string;
  status?: string;
  wallets_settings?: { wallet_id: Id; visible: number | boolean }[];
}

/** A transaction, as the API returns it. Expenses have a negative amount. */
export interface RawTransaction {
  id: Id;
  uuid?: string;
  user_id?: Id;
  wallet_id: Id;
  category_id: Id | null;
  amount: number | string;
  status?: string;
  start_date: string;
  offset?: string | null;
  note?: string | null;
  description?: string | null;
  foreign_currency?: string | null;
  foreign_amount?: number | string | null;
  is_pending?: number | boolean;
  linked_transaction_id?: Id | null;
  type?: string | null;
  transfer_type?: string | null;
  hashtags?: unknown;
}

/** A repeating transaction, as the API returns it. */
export interface RawTemplate extends RawTransaction {
  repeat: string;
  end_date?: string | null;
}

/**
 * A budget, as the API returns it. The lists of ids matter only when the matching `all_*` flag is
 * off.
 */
export interface RawBudget {
  id: Id;
  name: string;
  limit: number | string;
  currency: string;
  start_date: string;
  end_date?: string | null;
  period: string;
  status?: string;
  all_categories_selected?: number | boolean;
  all_users_selected?: number | boolean;
  all_wallets_selected?: number | boolean;
  categories?: Id[];
  users?: Id[];
  wallets?: Id[];
}

/** The signed-in user, as the API returns it. */
export interface RawProfile {
  id: Id;
  email: string;
  firstname?: string;
  lastname?: string;
  type?: string;
  global_currency?: string | null;
  premium_expiration?: string | null;
}

/** A short-lived session in memory. */
interface Session {
  accessToken: string;
  expiresAt: number;
  deviceUuid?: string;
}

/** How to send one request. The default is a POST that only reads. */
interface CallOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  /** Writes are never retried: a lost response does not mean that nothing was recorded. */
  write?: boolean;
}

/** The API did not accept the session. A new one may help. */
class SessionRefusedError extends AuthError {}

/** Transactions to request at a time. */
const PAGE_SIZE = 1000;
/** Upper limit that stops a paging loop which would never end. */
const MAX_PAGES = 200;
/** How often a read is tried in total. */
const READ_ATTEMPTS = 3;
/** HTTP statuses that are usually gone after a short wait. */
const RETRYABLE = new Set([429, 502, 503, 504]);

/** Explanations for the error codes of the sign-in service. */
const AUTH_MESSAGES: Record<string, string> = {
  INVALID_LOGIN_CREDENTIALS: 'Spendee rejected the email or password.',
  INVALID_PASSWORD: 'Spendee rejected the email or password.',
  EMAIL_NOT_FOUND: 'Spendee rejected the email or password.',
  INVALID_EMAIL: 'That email address is not valid.',
  USER_DISABLED: 'This Spendee account is disabled.',
  TOO_MANY_ATTEMPTS_TRY_LATER: 'Too many sign-in attempts. Wait a few minutes and try again.',
  TOKEN_EXPIRED: 'The saved Spendee session has expired. Run "spendee login" again.',
  INVALID_REFRESH_TOKEN: 'The saved Spendee session is not valid. Run "spendee login" again.',
  USER_NOT_FOUND: 'This Spendee account no longer exists.',
};

/** Shown when there are no credentials at all. */
export const SIGN_IN_HINT =
  'Not signed in to Spendee. Run "npx spendee-mcp login" in a terminal, or set SPENDEE_EMAIL and SPENDEE_PASSWORD.';

/** Whether a value is a plain JSON object. */
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Returns the list in a reply, which is either the reply itself or under one of the given keys.
 *
 * @throws {SpendeeError} When there is no list, which means that the API has changed.
 */
export function expectList<T>(value: unknown, what: string, ...keys: string[]): T[] {
  if (Array.isArray(value)) return value as T[];
  if (isObject(value)) {
    for (const key of keys) if (Array.isArray(value[key])) return value[key] as T[];
  }
  throw new SpendeeError(
    `Spendee returned ${what} in an unexpected format. Its private API may have changed; please open an issue.`,
  );
}

/** Thin client for Spendee's private web API. */
export class SpendeeClient {
  private session?: Session;
  private signingIn?: Promise<Session>;

  constructor(
    private readonly config: Config,
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
  ) {}

  /** Exchanges a password for a refresh token, so that the password need not be stored. */
  async signIn(email: string, password: string): Promise<string> {
    const result = await this.authRequest(
      'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword',
      { 'Content-Type': 'application/json' },
      JSON.stringify({ email, password, returnSecureToken: true }),
    );
    if (typeof result.refreshToken !== 'string') {
      throw new AuthError('Spendee did not return a session. Accounts with MFA are not supported.');
    }
    return result.refreshToken;
  }

  /** Reads the signed-in user. */
  async profile(): Promise<RawProfile> {
    const profile = await this.call('v1.4/user-get-profile');
    if (!isObject(profile) || profile.id === undefined) {
      throw new SpendeeError('Spendee returned the profile in an unexpected format.');
    }
    return profile as unknown as RawProfile;
  }

  /** Reads all wallets, deleted ones included. */
  async wallets(): Promise<RawWallet[]> {
    return expectList(await this.call('v1/wallet-get-all'), 'wallets', 'wallets');
  }

  /** Reads all categories, deleted ones included. */
  async categories(): Promise<RawCategory[]> {
    const result = await this.call('v1.6/get-all-user-categories', { method: 'GET' });
    return expectList(result, 'categories', 'categories');
  }

  /** Reads all budgets. */
  async budgets(): Promise<RawBudget[]> {
    const result = await this.call('v1.7/get-budgets', { method: 'GET' });
    return expectList(result, 'budgets', 'budgets');
  }

  /** Reads all repeating transactions. */
  async templates(): Promise<RawTemplate[]> {
    const result = await this.call('v1.8/get-transaction-templates', { method: 'GET' });
    return expectList(result, 'recurring transactions', 'templates', 'transaction_templates');
  }

  /**
   * Reads every transaction. Paging ends on a page that holds nothing new, not on a short page, so
   * a server-side cap below our page size, or an ignored offset, cannot cut the list or loop.
   */
  async transactions(): Promise<RawTransaction[]> {
    const seen = new Map<string, RawTransaction>();
    let offset = 0;
    for (let page = 0; page < MAX_PAGES; page++) {
      const result = await this.call('v1.8/wallet-get-transactions', {
        body: { offset, limit: PAGE_SIZE },
      });
      const items = expectList<RawTransaction>(result, 'transactions', 'transactions', 'items');
      const before = seen.size;
      for (const item of items) seen.set(String(item.id), item);
      if (seen.size === before) return [...seen.values()];
      offset += items.length;
    }
    throw new SpendeeError('This account has more transactions than this client can read.');
  }

  /** Creates an expense or income. The caller sets the sign of the amount. */
  createTransaction(body: Record<string, unknown>) {
    return this.call('v1.5/wallet-create-transaction', { body, write: true });
  }

  /** Creates a transfer between two wallets. */
  createTransfer(body: Record<string, unknown>) {
    return this.call('v1.5/transfer-funds', { body, write: true });
  }

  /** Creates a category. */
  createCategory(body: Record<string, unknown>) {
    return this.call('v1.4/wallet-create-category', { body, write: true });
  }

  /** Creates a wallet. */
  createWallet(body: Record<string, unknown>) {
    return this.call('v1/wallet-create', { body, write: true });
  }

  /** Sends a request and returns its result, with one new sign-in when the session is refused. */
  private async call(path: string, options: CallOptions = {}): Promise<unknown> {
    const session = await this.getSession();
    try {
      return await this.parse(path, await this.send(path, session, options));
    } catch (error) {
      if (!(error instanceof SessionRefusedError)) throw error;
    }
    // The request was refused before it ran, so repeating it once is safe for writes too.
    if (this.session === session) this.session = undefined;
    return this.parse(path, await this.send(path, await this.getSession(), options));
  }

  /**
   * Sends a request. Reads are repeated after network errors and busy replies, writes never are.
   * During sign-in there is only an access token, so that is accepted in place of a session.
   */
  private async send(path: string, session: Session | string, options: CallOptions) {
    const url = new URL(`${this.config.apiUrl}/${path}`);
    url.searchParams.set('clientVersion', 'master');
    url.searchParams.set('clientPlatform', 'WEB');
    const method = options.method ?? 'POST';
    const headers: Record<string, string> = {
      Accept: 'application/json',
      Authorization: `Bearer ${typeof session === 'string' ? session : session.accessToken}`,
      'Spendee-Platform': 'web',
      'Spendee-Version': 'master',
    };
    if (typeof session !== 'string' && session.deviceUuid) {
      headers['Device-Uuid'] = session.deviceUuid;
    }
    if (method === 'POST') headers['Content-Type'] = 'application/json';
    const body = method === 'POST' ? JSON.stringify(options.body ?? {}) : undefined;

    const attempts = options.write ? 1 : READ_ATTEMPTS;
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await this.fetchFn(url, {
          method,
          headers,
          body,
          redirect: 'error',
          signal: AbortSignal.timeout(this.config.timeoutMs),
        });
        if (attempt >= attempts || !RETRYABLE.has(response.status)) return response;
        await response.body?.cancel();
      } catch (error) {
        if (options.write) {
          throw new SpendeeError(
            `Lost contact with Spendee while saving (${describe(error)}). It may or may not have been recorded: check before trying again.`,
          );
        }
        if (attempt >= attempts) {
          throw new SpendeeError(`Cannot reach Spendee at ${url.host}: ${describe(error)}`);
        }
      }
      await this.sleep(500 * 2 ** (attempt - 1));
    }
  }

  /** Unwraps a reply. Many errors arrive with HTTP 200, so the status alone is not enough. */
  private async parse(path: string, response: Response): Promise<unknown> {
    const text = await response.text().catch(() => '');
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined;
    }
    const error = isObject(data) && isObject(data.error) ? data.error.message : undefined;
    const detail = typeof error === 'string' ? `: ${error.slice(0, 300)}` : '';
    // Older endpoints refuse a session with HTTP 200 and this service name. They give the same
    // answer for an endpoint that does not exist, so the message has to cover both.
    const refused = isObject(data) && data.service === 'api.unauthorized';
    if (response.status === 401 || refused) {
      throw new SessionRefusedError(
        `Spendee refused the session for ${path}${detail}. Run "spendee login" again. If that does not help, Spendee may have removed this endpoint: please open an issue.`,
      );
    }
    if (response.status === 429) throw new SpendeeError('Spendee is rate limiting. Try later.');
    if (!response.ok) {
      throw new SpendeeError(`Spendee answered HTTP ${response.status} for ${path}${detail}`);
    }
    if (data === undefined) {
      throw new SpendeeError(`Spendee sent a reply for ${path} that is not JSON.`);
    }
    if (isObject(data)) {
      if (typeof data.status === 'string' && 'service' in data && data.status !== 'SUCCESS') {
        throw new SpendeeError(`Spendee refused ${path}${detail || `: ${data.status}`}`);
      }
      if (isObject(data.error)) throw new SpendeeError(`Spendee refused ${path}${detail}`);
      if ('result' in data) return data.result;
    }
    return data;
  }

  /** Returns the current session or starts one. Calls at the same time share one sign-in. */
  private getSession(): Promise<Session> {
    if (this.session && this.session.expiresAt > Date.now()) return Promise.resolve(this.session);
    this.signingIn ??= this.startSession().finally(() => {
      this.signingIn = undefined;
    });
    return this.signingIn;
  }

  /** Signs in with a refresh token, and stores the new token when Google replaced it. */
  private async startSession(): Promise<Session> {
    const { refreshToken, stored } = await this.findRefreshToken();
    const token = await this.authRequest(
      'https://securetoken.googleapis.com/v1/token',
      { 'Content-Type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }).toString(),
    );
    const accessToken = token.access_token;
    if (typeof accessToken !== 'string') throw new AuthError('Spendee did not return a token.');
    if (stored && typeof token.refresh_token === 'string' && token.refresh_token !== refreshToken) {
      saveCredentials(this.config.credentialsPath, {
        ...stored,
        refreshToken: token.refresh_token,
      });
    }

    const login = await this.parse(
      'v3/auth/login',
      await this.send('v3/auth/login', accessToken, {
        body: {
          global_currency: 'USD',
          default_wallet_name: 'Cash Wallet',
          timezone: this.config.timezone,
          platform: 'web',
          version: 'master',
          credential: null,
        },
      }),
    );
    const lifetime = Number(token.expires_in) || 3600;
    this.session = {
      accessToken,
      expiresAt: Date.now() + Math.max(lifetime - 60, 30) * 1000,
      deviceUuid:
        isObject(login) && typeof login.device_uuid === 'string' ? login.device_uuid : undefined,
    };
    return this.session;
  }

  /** Finds credentials: a token variable first, then email and password, then the saved session. */
  private async findRefreshToken() {
    const { email, password, refreshToken, credentialsPath } = this.config;
    if (refreshToken) return { refreshToken };
    if (email && password) return { refreshToken: await this.signIn(email, password) };
    if (email || password) {
      throw new AuthError('Set both SPENDEE_EMAIL and SPENDEE_PASSWORD, or neither.');
    }
    const stored = readCredentials(credentialsPath);
    if (!stored) throw new AuthError(SIGN_IN_HINT);
    return { refreshToken: stored.refreshToken, stored };
  }

  /** Calls one of the Google sign-in services and translates its error codes. */
  private async authRequest(url: string, headers: Record<string, string>, body: string) {
    let response: Response;
    try {
      response = await this.fetchFn(`${url}?key=${encodeURIComponent(this.config.firebaseKey)}`, {
        method: 'POST',
        headers,
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (error) {
      throw new SpendeeError(`Cannot reach the sign-in service: ${describe(error)}`);
    }
    const data: unknown = await response.json().catch(() => undefined);
    if (response.ok && isObject(data)) return data;
    const raw = isObject(data) && isObject(data.error) ? String(data.error.message) : '';
    const code = raw.split(' ')[0] ?? '';
    throw new AuthError(
      AUTH_MESSAGES[code] ?? `Sign-in failed (${code || `HTTP ${response.status}`}).`,
    );
  }
}

/** A short reason for a failed request. */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  if (error.name === 'TimeoutError') return 'timed out';
  return error.cause instanceof Error ? error.cause.message : error.message;
}

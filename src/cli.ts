#!/usr/bin/env node
/**
 * The `spendee` command. It also starts the MCP server, so one file covers both uses.
 *
 * Results go to stdout and everything else to stderr, so that output can be piped.
 */

import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { SpendeeClient } from './client.js';
import { deleteCredentials, loadConfig, readEnv, saveCredentials } from './config.js';
import { SpendeeError } from './errors.js';
import { serveHttp } from './http.js';
import { createServer } from './server.js';
import {
  type Draft,
  type Filter,
  GROUPS,
  type Group,
  type Kind,
  SpendeeService,
} from './service.js';
import {
  CLIENTS,
  type ClientName,
  configFile,
  instructions,
  launchConfig,
  writeConfig,
} from './setup.js';
import { clean, money, Prompter, splitArgs, table } from './terminal.js';
import { VERSION } from './version.js';

/** Text of `spendee help`. */
const HELP = `spendee ${VERSION}: Spendee in your terminal, and an MCP server for AI assistants (unofficial)

Usage: spendee <command> [options]

Look things up
  wallets                     Wallets and balances
  categories                  Categories (--type expense|income)
  tx                          Transactions, newest first
  summary                     Totals for a period (--by ${GROUPS.join('|')})
  budgets                     Budgets and what is left
  recurring                   Repeating transactions

Record
  add <amount> <category> [note]      Expense or income, decided by the category
  transfer <amount> <from> <to>       Between wallets of the same currency

Account
  login                       Sign in and save a session (not your password)
  logout                      Remove the saved session
  doctor                      Check the setup and the connection

MCP server
  serve                       Serve over stdio (the default when started by an MCP client)
  serve --http                Serve over HTTP (--host, --port)
  setup <client>              Show how to add it to a client; --write edits its config
                              Clients: ${CLIENTS.join(', ')}

Other
  shell                       Interactive prompt (the default in a terminal)
  help, version

Options
  -f, --from <date>    -t, --to <date>      Period, as YYYY-MM-DD
  -w, --wallet <name>  -c, --category <name>
  -q, --text <text>    --type <type>        expense, income or transfer
  -n, --limit <count>                       Transactions to show (default 20)
  -d, --date <date>    -m, --note <text>    For add and transfer
  -y, --yes                                 Do not ask before saving
      --json                                Print JSON

Examples
  spendee add 4.50 Coffee "Flat white" -w Cash
  spendee tx --from 2026-01-01 -c Groceries
  spendee summary --by month --from 2026-01-01
`;

/** All options. They are shared by the commands, and each command reads those it knows. */
const OPTIONS = {
  from: { type: 'string', short: 'f' },
  to: { type: 'string', short: 't' },
  wallet: { type: 'string', short: 'w' },
  category: { type: 'string', short: 'c' },
  text: { type: 'string', short: 'q' },
  type: { type: 'string' },
  limit: { type: 'string', short: 'n' },
  by: { type: 'string' },
  date: { type: 'string', short: 'd' },
  note: { type: 'string', short: 'm' },
  email: { type: 'string' },
  yes: { type: 'boolean', short: 'y' },
  json: { type: 'boolean' },
  http: { type: 'boolean' },
  host: { type: 'string' },
  port: { type: 'string' },
  write: { type: 'boolean' },
  local: { type: 'boolean' },
  'allow-writes': { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} as const;

/** Splits arguments into options and words. Unknown options are errors. */
const parse = (args: string[]) =>
  parseArgs({ args, options: OPTIONS, allowPositionals: true, strict: true });
type Values = ReturnType<typeof parse>['values'];

/** Prints a result. */
const out = (text: string) => void process.stdout.write(`${text}\n`);
/** Prints a remark, question or error. */
const note = (text: string) => void process.stderr.write(`${text}\n`);

/** Checks an option that takes one of a few words. */
function oneOf<T extends string>(value: string | undefined, allowed: readonly T[], option: string) {
  if (value !== undefined && !allowed.includes(value as T)) {
    throw new SpendeeError(`--${option} must be one of: ${allowed.join(', ')}`);
  }
  return value as T | undefined;
}

/** Reads a decimal number. */
function toNumber(value: string | undefined, what: string): number {
  const number = value?.trim() ? Number(value) : Number.NaN;
  if (!Number.isFinite(number)) throw new SpendeeError(`${what} must be a number, such as 12.50.`);
  return number;
}

/** Reads a whole number within limits. */
function toInteger(value: string, option: string, min: number, max: number): number {
  const number = toNumber(value, `--${option}`);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new SpendeeError(`--${option} must be a whole number from ${min} to ${max}.`);
  }
  return number;
}

/** Collects the filter options. */
const filterFrom = (values: Values, kinds: readonly Kind[]): Filter => ({
  from: values.from,
  to: values.to,
  wallet: values.wallet,
  category: values.category,
  text: values.text,
  type: oneOf(values.type, kinds, 'type'),
});

/** Runs commands. The interactive prompt keeps one instance, and with it the session and cache. */
class Cli {
  private config = loadConfig();
  private service = this.newService();
  private prompter?: Prompter;
  private inShell = false;

  private newService() {
    return new SpendeeService(new SpendeeClient(this.config), this.config);
  }

  /** Runs one command. */
  async run(args: string[]): Promise<void> {
    const { values, positionals } = parse(args);
    const [command, ...rest] = positionals;
    if (values.version || command === 'version') return out(VERSION);
    if (values.help || command === 'help') return out(HELP);
    switch (command) {
      case undefined:
        // MCP clients start the server with pipes and often without arguments.
        return process.stdin.isTTY ? this.shell() : this.serve(values);
      case 'serve':
        return this.serve(values);
      case 'shell':
        return this.shell();
      case 'setup':
        return this.setup(rest[0], values);
      case 'login':
        return this.login(values);
      case 'logout':
        deleteCredentials(this.config.credentialsPath);
        this.service = this.newService();
        return out('Signed out. The saved session was removed from this computer.');
      case 'doctor':
        return this.doctor();
      case 'wallets':
        return this.wallets(values);
      case 'categories':
        return this.categories(values);
      case 'tx':
      case 'transactions':
        return this.transactions(values);
      case 'summary':
        return this.summary(values);
      case 'budgets':
        return this.budgets(values);
      case 'recurring':
        return this.recurring(values);
      case 'add':
        return this.add(rest, values);
      case 'transfer':
        return this.transfer(rest, values);
      default:
        throw new SpendeeError(`Unknown command "${command}". Run "spendee help".`);
    }
  }

  /** Stops reading from the terminal. */
  close() {
    this.prompter?.close();
    this.prompter = undefined;
  }

  /** Asks a question with the shared prompter. */
  private ask(question: string, options?: { hidden?: boolean }) {
    this.prompter ??= new Prompter();
    return this.prompter.ask(question, options);
  }

  /** Reads commands until the user leaves. An error ends the command, not the prompt. */
  private async shell() {
    if (this.inShell) return;
    this.inShell = true;
    note(`spendee ${VERSION}. Type "help" for commands, "exit" to leave.`);
    for (;;) {
      const line = await this.ask('spendee> ');
      if (line === undefined) return;
      try {
        const args = splitArgs(line);
        if (args[0] === 'exit' || args[0] === 'quit') return;
        if (args[0] === 'serve') throw new SpendeeError('Run "spendee serve" outside the shell.');
        if (args.length) await this.run(args);
      } catch (error) {
        note(errorText(error));
      }
    }
  }

  /** Starts the MCP server over stdio or HTTP. Over stdio, stdout belongs to the protocol. */
  private async serve(values: Values) {
    if (!values.http) {
      const server = createServer(this.service);
      await server.connect(new StdioServerTransport());
      note(`spendee-mcp ${VERSION} is serving MCP over stdio`);
      return;
    }
    const configured = readEnv(process.env, 'SPENDEE_HTTP_TOKEN');
    if (configured && configured.length < 16) {
      throw new SpendeeError('SPENDEE_HTTP_TOKEN must have at least 16 characters.');
    }
    const token = configured ?? randomBytes(24).toString('base64url');
    const { server, url } = await serveHttp(() => createServer(this.service), {
      host: values.host ?? '127.0.0.1',
      port: toInteger(values.port ?? '3333', 'port', 0, 65535),
      token,
      allowedOrigins: readEnv(process.env, 'SPENDEE_HTTP_ALLOWED_ORIGINS')
        ?.split(',')
        .map((origin) => origin.trim()),
    });
    note(`spendee-mcp ${VERSION} is serving MCP at ${url}`);
    note(
      configured
        ? 'Clients must send the bearer token in SPENDEE_HTTP_TOKEN.'
        : `Bearer token for this run: ${token}\nSet SPENDEE_HTTP_TOKEN to choose your own.`,
    );
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => {
        server.close();
        server.closeAllConnections();
      });
    }
  }

  /** Shows or writes the configuration of an MCP client. */
  private setup(name: string | undefined, values: Values) {
    if (!name) throw new SpendeeError(`Name a client: ${CLIENTS.join(', ')}`);
    const client = oneOf(name, CLIENTS, 'client') as ClientName;
    const launch = launchConfig({
      local: values.local ? fileURLToPath(import.meta.url) : undefined,
      allowWrites: Boolean(values['allow-writes']),
    });
    const file = configFile(client);
    if (!values.write) {
      note(
        file
          ? `Merge this into ${file}, or run the command again with --write:`
          : 'Run this command:',
      );
      return out(instructions(client, launch));
    }
    if (!file)
      throw new SpendeeError(`--write works for claude-desktop and cursor, not ${client}.`);
    const { backup } = writeConfig(file, launch);
    out(`Added spendee to ${file}. Restart the app to load it.`);
    if (backup) note(`The previous file is at ${backup}`);
  }

  /** Signs in, and saves the session once it is known to work. */
  private async login(values: Values) {
    note('Your password goes only to the sign-in service that Spendee uses, and is not saved.');
    const email = (values.email ?? (await this.ask('Email: ')))?.trim();
    const password = email && (await this.ask('Password: ', { hidden: true }));
    if (!email || !password) throw new SpendeeError('Sign-in cancelled.');
    const refreshToken = await new SpendeeClient(this.config).signIn(email, password);
    // Check the session before replacing one that works.
    const config = { ...this.config, email: undefined, password: undefined, refreshToken };
    const profile = await new SpendeeClient(config).profile();
    saveCredentials(this.config.credentialsPath, { email, refreshToken });
    this.service = this.newService();
    out(`Signed in as ${clean(profile.email)}.`);
    note(`The session is saved in ${this.config.credentialsPath}`);
    if (this.config.refreshToken || this.config.email) {
      note('SPENDEE_* sign-in variables are set and take priority over the saved session.');
    }
  }

  /** Shows the settings and tries every kind of read. */
  private async doctor() {
    const { config } = this;
    const source = config.refreshToken
      ? 'SPENDEE_REFRESH_TOKEN'
      : config.email
        ? 'SPENDEE_EMAIL and SPENDEE_PASSWORD'
        : config.credentialsPath;
    out(`Version    ${VERSION} (Node.js ${process.versions.node})`);
    out(`API        ${config.apiUrl}`);
    out(`Time zone  ${config.timezone}`);
    out(`Sign-in    ${source}`);
    out(`MCP writes ${config.allowWrites ? 'allowed' : 'off (SPENDEE_ALLOW_WRITES)'}`);
    let failed = false;
    const checks: [string, () => Promise<string>][] = [
      ['Account', async () => clean((await this.service.profile()).email)],
      ['Wallets', async () => String((await this.service.wallets()).length)],
      ['Categories', async () => String((await this.service.categories()).length)],
      ['Transactions', async () => String((await this.service.search({}, 1)).total)],
      ['Budgets', async () => String((await this.service.budgets()).length)],
      ['Recurring', async () => String((await this.service.recurring()).length)],
    ];
    for (const [name, check] of checks) {
      try {
        out(`ok    ${name}: ${await check()}`);
      } catch (error) {
        failed = true;
        out(`FAIL  ${name}: ${errorText(error)}`);
        if (name === 'Account') break;
      }
    }
    if (failed) throw new SpendeeError('Some checks failed.');
  }

  private async wallets(values: Values) {
    const wallets = await this.service.wallets();
    if (values.json) return json(wallets);
    out(
      table(wallets, [
        { title: 'WALLET', value: (w) => w.name },
        { title: 'BALANCE', value: (w) => money(w.balance, w.currency), right: true },
        { title: '', value: (w) => (w.bank_connected ? 'bank' : '') },
        { title: 'ID', value: (w) => w.id },
      ]),
    );
  }

  private async categories(values: Values) {
    const type = oneOf(values.type, ['expense', 'income'] as const, 'type');
    const categories = await this.service.categories(type);
    if (values.json) return json(categories);
    out(
      table(categories, [
        { title: 'TYPE', value: (c) => c.type },
        { title: 'CATEGORY', value: (c) => c.name },
        { title: 'ID', value: (c) => c.id },
      ]),
    );
  }

  private async transactions(values: Values) {
    const limit = toInteger(values.limit ?? '20', 'limit', 1, 1_000_000);
    const result = await this.service.search(
      filterFrom(values, ['expense', 'income', 'transfer']),
      limit,
    );
    if (values.json) return json(result);
    if (!result.total) return note('No transactions match.');
    out(
      table(result.transactions, [
        { title: 'DATE', value: (t) => t.date },
        { title: 'AMOUNT', value: (t) => money(t.amount, t.currency), right: true },
        { title: 'CATEGORY', value: (t) => (t.type === 'transfer' ? 'Transfer' : t.category) },
        { title: 'WALLET', value: (t) => t.wallet },
        { title: 'NOTE', value: (t) => t.note },
      ]),
    );
    if (result.total > limit) note(`${limit} of ${result.total}. Use --limit to see more.`);
  }

  private async summary(values: Values) {
    const by = oneOf(values.by, GROUPS, 'by') as Group | undefined;
    const result = await this.service.summarize(filterFrom(values, ['expense', 'income']), by);
    if (values.json) return json(result);
    note(`${result.from} to ${result.to}, without transfers`);
    if (!result.currencies.length) return note('No transactions match.');
    for (const { currency, groups, ...total } of result.currencies) {
      const amount = (value: number) => (value ? money(value, currency) : '');
      out(
        table(
          [...groups, { name: 'TOTAL', ...total }],
          [
            { title: result.group_by.toUpperCase(), value: (g) => g.name },
            { title: 'EXPENSE', value: (g) => amount(g.expense), right: true },
            { title: 'INCOME', value: (g) => amount(g.income), right: true },
            { title: 'NET', value: (g) => money(g.net, currency), right: true },
            { title: 'COUNT', value: (g) => g.count, right: true },
          ],
        ),
      );
    }
  }

  private async budgets(values: Values) {
    const budgets = await this.service.budgets();
    if (values.json) return json(budgets);
    if (!budgets.length) return note('No budgets.');
    const show = (amount: number | null, currency: string) =>
      amount === null ? '-' : money(amount, currency);
    out(
      table(budgets, [
        { title: 'BUDGET', value: (b) => b.name },
        { title: 'LIMIT', value: (b) => money(b.limit, b.currency), right: true },
        { title: 'SPENT', value: (b) => show(b.spent, b.currency), right: true },
        { title: 'LEFT', value: (b) => show(b.remaining, b.currency), right: true },
        {
          title: 'USED',
          value: (b) => (b.used_percent === null ? '-' : `${b.used_percent}%`),
          right: true,
        },
        { title: 'PERIOD', value: (b) => (b.window ? `${b.window.from} to ${b.window.to}` : '-') },
      ]),
    );
  }

  private async recurring(values: Values) {
    const items = await this.service.recurring();
    if (values.json) return json(items);
    if (!items.length) return note('No recurring transactions.');
    out(
      table(items, [
        { title: 'REPEATS', value: (t) => t.repeat },
        { title: 'AMOUNT', value: (t) => money(t.amount, t.currency), right: true },
        { title: 'CATEGORY', value: (t) => t.category },
        { title: 'WALLET', value: (t) => t.wallet },
        { title: 'NOTE', value: (t) => t.note },
      ]),
    );
  }

  private async add(args: string[], values: Values) {
    const [amount, category = values.category, ...words] = args;
    if (!category) throw new SpendeeError('Usage: spendee add <amount> <category> [note]');
    await this.save(
      await this.service.draftTransaction({
        amount: toNumber(amount, 'The amount'),
        category,
        wallet: values.wallet,
        note: values.note ?? (words.join(' ') || undefined),
        date: values.date,
      }),
      values,
    );
  }

  private async transfer(args: string[], values: Values) {
    const [amount, from, to] = args;
    if (!from || !to) throw new SpendeeError('Usage: spendee transfer <amount> <from> <to>');
    await this.save(
      await this.service.draftTransfer({
        amount: toNumber(amount, 'The amount'),
        from_wallet: from,
        to_wallet: to,
        note: values.note,
        date: values.date,
      }),
      values,
    );
  }

  /** Shows the preview, asks, and saves. */
  private async save({ preview, commit }: Draft, values: Values) {
    if (!values.yes) {
      for (const [key, value] of Object.entries(preview)) {
        if (value !== null) note(`  ${key.replace('_', ' ').padEnd(12)}${clean(value)}`);
      }
      const answer = await this.ask('Save this? [y/N] ');
      if (!/^y(es)?$/i.test(answer?.trim() ?? '')) throw new SpendeeError('Nothing was saved.');
    }
    const saved = await commit();
    if (values.json) json(saved);
    else out('Saved.');
  }
}

/** Prints a result as JSON. */
function json(value: unknown) {
  out(JSON.stringify(value, null, 2));
}

/** The message to show for an error. With DEBUG set, unexpected errors include the stack. */
function errorText(error: unknown): string {
  if (error instanceof SpendeeError) return clean(error.message);
  if (!(error instanceof Error)) return String(error);
  const { code } = error as NodeJS.ErrnoException;
  // Bad options and system errors, such as a port in use, explain themselves.
  return code || !process.env.DEBUG ? clean(error.message) : (error.stack ?? error.message);
}

process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  // The reader left early, as in "spendee tx | head".
  if (error.code === 'EPIPE') process.exit(0);
  throw error;
});

let cli: Cli | undefined;
try {
  cli = new Cli();
  await cli.run(process.argv.slice(2));
} catch (error) {
  note(errorText(error));
  process.exitCode = 1;
} finally {
  cli?.close();
}

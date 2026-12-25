/**
 * What the MCP tools and the terminal commands do.
 *
 * This layer turns names into ids, filters and adds up transactions, and checks every write before
 * it is sent. It knows nothing about MCP or the terminal.
 */

import type {
  Id,
  RawCategory,
  RawTemplate,
  RawTransaction,
  RawWallet,
  SpendeeClient,
} from './client.js';
import type { Config } from './config.js';
import { assertDate, periodWindow, today, toLocal, toStored, weekStart } from './dates.js';
import { SpendeeError } from './errors.js';

/** What a transaction does. Transfers between own wallets are neither expense nor income. */
export type Kind = 'expense' | 'income' | 'transfer';
/** Ways to group a summary. */
export const GROUPS = ['category', 'wallet', 'day', 'week', 'month', 'currency'] as const;
/** One of {@link GROUPS}. */
export type Group = (typeof GROUPS)[number];

/** A transaction as shown to people and assistants: local time, names instead of ids. */
export interface TransactionView {
  id: Id;
  date: string;
  type: Kind;
  amount: number;
  currency: string;
  wallet: string;
  category: string | null;
  note: string | null;
  original?: { amount: number; currency: string };
  pending?: true;
}

/** Conditions for transactions. All that are set must match. Both dates are inclusive. */
export interface Filter {
  from?: string;
  to?: string;
  wallet?: string;
  category?: string;
  type?: Kind;
  text?: string;
  min_amount?: number;
  max_amount?: number;
}

/** Input for an expense or income. The amount is positive, and the category sets the sign. */
export interface NewTransaction {
  amount: number;
  category: string;
  wallet?: string;
  note?: string;
  date?: string;
}

/** Input for a transfer between two wallets of the same currency. */
export interface NewTransfer {
  amount: number;
  from_wallet: string;
  to_wallet: string;
  note?: string;
  date?: string;
}

/** A write that has been checked but not sent. */
export interface Draft {
  preview: Record<string, unknown>;
  commit: () => Promise<Record<string, unknown>>;
}

/** Active wallets and categories. */
interface Snapshot {
  wallets: RawWallet[];
  categories: RawCategory[];
}

/** A transaction in both forms, with its local calendar day. */
interface Entry {
  raw: RawTransaction;
  view: TransactionView;
  day: string;
}

/** How long results are reused. One question often needs the same data several times. */
const CACHE_MS = 60_000;

/** Compares ids, which can be a number in one reply and a string in another. */
const same = (a: Id | null | undefined, b: Id | null | undefined) => String(a) === String(b);
/** Removes the noise that adding decimal fractions leaves behind, such as 0.30000000000000004. */
const round = (value: number) => Math.round((value + Number.EPSILON) * 1e6) / 1e6;
/** Whether a record is not deleted. */
const isActive = (item: { status?: string }) => !item.status || item.status === 'active';

/** Decides whether a transaction is an expense, income or transfer. */
function kindOf(raw: RawTransaction): Kind {
  const regular = !raw.type || raw.type.toUpperCase() === 'REGULAR';
  if (!regular || raw.transfer_type || raw.linked_transaction_id) return 'transfer';
  return Number(raw.amount) < 0 ? 'expense' : 'income';
}

/** Finds one item by id or name. Only reads may match on part of a name. */
function pick<T extends { id: Id; name: string; uuid?: string }>(
  items: T[],
  query: string,
  what: string,
  partial: boolean,
): T {
  const wanted = query.trim().toLowerCase();
  const byId = items.find((item) => same(item.id, wanted) || item.uuid?.toLowerCase() === wanted);
  if (byId) return byId;
  let matches = items.filter((item) => item.name.trim().toLowerCase() === wanted);
  if (!matches.length && partial && wanted) {
    matches = items.filter((item) => item.name.toLowerCase().includes(wanted));
  }
  if (matches.length === 1 && matches[0]) return matches[0];
  const list = (matches.length ? matches : items)
    .slice(0, 30)
    .map((item) => `${item.name} (id ${item.id})`)
    .join(', ');
  throw new SpendeeError(
    matches.length
      ? `More than one ${what} matches "${query}". Use an id: ${list}`
      : `No ${what} matches "${query}". Available: ${list || 'none'}`,
  );
}

/** Returns the amount when it is above zero. */
function positive(amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new SpendeeError('The amount must be greater than zero. The category sets the sign.');
  }
  return amount;
}

/** The operations of this project for one Spendee account. */
export class SpendeeService {
  private readonly cache = new Map<string, { at: number; value: Promise<unknown> }>();

  constructor(
    private readonly client: SpendeeClient,
    readonly config: Config,
    private readonly now = () => new Date(),
  ) {}

  /** The account: name, email, plan and main currency. */
  async profile() {
    const p = await this.client.profile();
    return {
      id: p.id,
      name: [p.firstname, p.lastname].filter(Boolean).join(' ') || null,
      email: p.email,
      plan: p.type ?? null,
      currency: p.global_currency ?? null,
    };
  }

  /** Active wallets, in the order of the app. */
  async wallets() {
    const { wallets } = await this.snapshot();
    return wallets.map((w) => ({
      id: w.id,
      name: w.name,
      balance: round(Number(w.balance)),
      currency: w.currency,
      bank_connected: Boolean(w.bank),
      shared_with_me: w.is_my === false,
      hidden: w.is_visible === false,
    }));
  }

  /** Active categories, sorted by type and name. */
  async categories(type?: 'expense' | 'income') {
    const { categories } = await this.snapshot();
    return categories
      .filter((c) => !type || c.type === type)
      .map((c) => ({ id: c.id, name: c.name, type: c.type }))
      .sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
  }

  /** Finds transactions, newest first. `next_offset` is present when there are more. */
  async search(filter: Filter = {}, limit = 50, offset = 0) {
    const entries = await this.filtered(filter);
    const page = entries.slice(offset, offset + limit).map((entry) => entry.view);
    const next = offset + page.length;
    return {
      total: entries.length,
      ...(next < entries.length ? { next_offset: next } : {}),
      transactions: page,
    };
  }

  /** Totals per currency. Currencies are never added together, and transfers are left out. */
  async summarize(filter: Filter = {}, groupBy: Group = 'category') {
    const day = today(this.config.timezone, this.now());
    const to = filter.to ?? day;
    const from = filter.from ?? `${to.slice(0, 8)}01`;
    const entries = await this.filtered({ ...filter, from, to });

    type Totals = { income: number; expense: number; count: number };
    const empty = (): Totals => ({ income: 0, expense: 0, count: 0 });
    const currencies = new Map<string, { all: Totals; groups: Map<string, Totals> }>();
    let transfers = 0;
    for (const { view, day: date } of entries) {
      if (view.type === 'transfer') {
        transfers++;
        continue;
      }
      const key = {
        category: view.category ?? 'Uncategorized',
        wallet: view.wallet,
        day: date,
        week: weekStart(date),
        month: date.slice(0, 7),
        currency: view.currency,
      }[groupBy];
      const bucket = currencies.get(view.currency) ?? { all: empty(), groups: new Map() };
      currencies.set(view.currency, bucket);
      const group = bucket.groups.get(key) ?? empty();
      bucket.groups.set(key, group);
      for (const totals of [bucket.all, group]) {
        totals[view.type] += Math.abs(view.amount);
        totals.count++;
      }
    }

    const finish = (t: Totals) => ({
      income: round(t.income),
      expense: round(t.expense),
      net: round(t.income - t.expense),
      count: t.count,
    });
    const byTime = groupBy === 'day' || groupBy === 'week' || groupBy === 'month';
    return {
      from,
      to,
      group_by: groupBy,
      transfers_excluded: transfers,
      currencies: [...currencies].map(([currency, bucket]) => ({
        currency,
        ...finish(bucket.all),
        groups: [...bucket.groups]
          .map(([name, totals]) => ({ name, ...finish(totals) }))
          .sort((a, b) =>
            byTime ? a.name.localeCompare(b.name) : b.expense - a.expense || b.income - a.income,
          ),
      })),
    };
  }

  /**
   * Active budgets with the amount spent in the current period.
   *
   * Only expenses in the currency of the budget count. The number of others is reported.
   */
  async budgets() {
    const [budgets, entries, { wallets, categories }] = await Promise.all([
      this.client.budgets(),
      this.entries(),
      this.snapshot(),
    ]);
    const day = today(this.config.timezone, this.now());
    return budgets.filter(isActive).map((b) => {
      const limit = Number(b.limit);
      const allWallets = Boolean(b.all_wallets_selected);
      const allCategories = Boolean(b.all_categories_selected);
      const includes = (all: boolean, ids: Id[] | undefined, id: Id | null | undefined) =>
        all || (ids ?? []).some((candidate) => same(candidate, id));
      const window = periodWindow(b.period, b.start_date.slice(0, 10), b.end_date, day);
      let spent = 0;
      let skipped = 0;
      for (const { raw, view, day: date } of entries) {
        if (!window || view.type !== 'expense' || date < window.from || date > window.to) continue;
        if (!includes(allWallets, b.wallets, raw.wallet_id)) continue;
        if (!includes(allCategories, b.categories, raw.category_id)) continue;
        if (!includes(Boolean(b.all_users_selected), b.users, raw.user_id)) continue;
        if (view.currency === b.currency) spent += Math.abs(view.amount);
        else skipped++;
      }
      const names = (items: { id: Id; name: string }[], ids: Id[] | undefined) =>
        (ids ?? []).map((id) => items.find((item) => same(item.id, id))?.name ?? String(id));
      return {
        id: b.id,
        name: b.name,
        limit,
        currency: b.currency,
        period: b.period,
        wallets: allWallets ? 'all' : names(wallets, b.wallets),
        categories: allCategories ? 'all' : names(categories, b.categories),
        window: window ?? null,
        spent: window ? round(spent) : null,
        remaining: window ? round(limit - spent) : null,
        used_percent: window && limit > 0 ? Math.round((spent / limit) * 1000) / 10 : null,
        ...(skipped ? { other_currency_transactions_not_counted: skipped } : {}),
      };
    });
  }

  /** Active repeating transactions. */
  async recurring() {
    const [templates, lookup] = await Promise.all([this.client.templates(), this.lookup()]);
    return templates.filter(isActive).map((template: RawTemplate) => {
      const { date, ...view } = this.toView(template, lookup);
      return {
        ...view,
        repeat: template.repeat,
        started: date.slice(0, 10),
        ends: template.end_date ?? null,
      };
    });
  }

  /** Checks a new expense or income. */
  async draftTransaction(input: NewTransaction): Promise<Draft> {
    const amount = positive(input.amount);
    const { wallets, categories } = await this.snapshot();
    const wallet = this.targetWallet(wallets, input.wallet);
    const category = pick(categories, input.category, 'category', false);
    if (category.type !== 'expense' && category.type !== 'income') {
      throw new SpendeeError(`"${category.name}" is not an expense or income category.`);
    }
    const signed = category.type === 'income' ? amount : -amount;
    const when = toStored(input.date, this.config.timezone, this.now());
    return this.draft(
      {
        type: category.type,
        amount: signed,
        currency: wallet.currency,
        wallet: wallet.name,
        category: category.name,
        note: input.note ?? null,
        date: toLocal(when.start_date, when.offset, this.config.timezone),
      },
      () =>
        this.client.createTransaction({
          wallet_id: wallet.id,
          current_wallet: wallet.id,
          category_id: category.id,
          amount: signed,
          note: input.note ?? null,
          hashtags: {},
          repeat: 'never',
          reminder: 'never',
          foreign_currency: null,
          foreign_amount: null,
          foreign_rate: 1,
          ...when,
        }),
    );
  }

  /** Checks a new transfer. Both wallets must be manual and have the same currency. */
  async draftTransfer(input: NewTransfer): Promise<Draft> {
    const amount = positive(input.amount);
    const { wallets } = await this.snapshot();
    const source = pick(wallets, input.from_wallet, 'wallet', false);
    const target = pick(wallets, input.to_wallet, 'wallet', false);
    for (const wallet of [source, target]) this.assertManual(wallet);
    if (same(source.id, target.id)) throw new SpendeeError('Choose two different wallets.');
    if (source.currency !== target.currency) {
      throw new SpendeeError(
        `Transfers between currencies (${source.currency} to ${target.currency}) are not supported. Use the Spendee app.`,
      );
    }
    const { id: userId } = await this.client.profile();
    const when = toStored(input.date, this.config.timezone, this.now());
    return this.draft(
      {
        type: 'transfer',
        amount,
        currency: source.currency,
        from_wallet: source.name,
        to_wallet: target.name,
        note: input.note ?? null,
        date: toLocal(when.start_date, when.offset, this.config.timezone),
      },
      () =>
        this.client.createTransfer({
          source_wallet_id: source.id,
          destination_wallet_id: target.id,
          user_id: userId,
          amount: String(amount),
          currency: source.currency,
          repeat: 'never',
          reminder: 'never',
          note: input.note ?? null,
          hashtags: null,
          additional_exchange_rate_info: [],
          ...when,
        }),
    );
  }

  /** Checks a new category. A name can be used once for each type. */
  async draftCategory(input: {
    name: string;
    type: 'expense' | 'income';
    wallet?: string;
  }): Promise<Draft> {
    const name = input.name.trim();
    if (!name) throw new SpendeeError('The category needs a name.');
    const { wallets, categories } = await this.snapshot();
    if (
      categories.some((c) => c.type === input.type && c.name.toLowerCase() === name.toLowerCase())
    ) {
      throw new SpendeeError(`There is already an ${input.type} category named "${name}".`);
    }
    const wallet = this.targetWallet(wallets, input.wallet, true);
    return this.draft({ name, type: input.type, wallet: wallet.name }, () =>
      this.client.createCategory({
        name,
        type: input.type,
        image_id: 1,
        color: '#f5534b',
        status: 'active',
        wallets_settings: [{ wallet_id: wallet.id, visible: 1, position: 1 }],
      }),
    );
  }

  /** Checks a new wallet. The name must be new. */
  async draftWallet(input: {
    name: string;
    currency: string;
    starting_balance?: number;
  }): Promise<Draft> {
    const name = input.name.trim();
    const currency = input.currency.trim().toUpperCase();
    if (!name) throw new SpendeeError('The wallet needs a name.');
    if (!/^[A-Z]{3}$/.test(currency)) {
      throw new SpendeeError('Use a three-letter currency code, such as EUR.');
    }
    const { wallets } = await this.snapshot();
    if (wallets.some((w) => w.name.toLowerCase() === name.toLowerCase())) {
      throw new SpendeeError(`There is already a wallet named "${name}".`);
    }
    const body = { name, currency, starting_balance: input.starting_balance ?? 0 };
    return this.draft(body, () => this.client.createWallet({ ...body, order: wallets.length + 1 }));
  }

  /** Pairs a preview with the request that it describes. */
  private draft(preview: Record<string, unknown>, send: () => Promise<unknown>): Draft {
    return {
      preview,
      commit: async () => {
        try {
          const result = await send();
          const id =
            typeof result === 'object' && result !== null && 'id' in result ? result.id : result;
          return typeof id === 'number' || typeof id === 'string' ? { id, ...preview } : preview;
        } finally {
          // Also after a failure: a write whose reply was lost may still have been recorded.
          this.cache.clear();
        }
      },
    };
  }

  /** The wallet to write to: the named one, the default one, or the only manual one. */
  private targetWallet(wallets: RawWallet[], query?: string, allowBank = false): RawWallet {
    const wanted = query ?? this.config.defaultWallet;
    const manual = wallets.filter((w) => !w.bank);
    let wallet: RawWallet;
    if (wanted) wallet = pick(wallets, wanted, 'wallet', false);
    else if (manual.length === 1 && manual[0]) wallet = manual[0];
    else {
      const names = manual.map((w) => w.name).join(', ');
      throw new SpendeeError(
        `Name the wallet to use, or set SPENDEE_DEFAULT_WALLET. Available: ${names || 'none'}`,
      );
    }
    if (!allowBank) this.assertManual(wallet);
    return wallet;
  }

  /** Refuses wallets that a bank fills in. */
  private assertManual(wallet: RawWallet) {
    if (wallet.bank) {
      throw new SpendeeError(
        `"${wallet.name}" is synced from a bank, so entries cannot be added to it by hand.`,
      );
    }
  }

  /** Reuses a recent result. Failures are not kept. */
  private cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && this.now().getTime() - hit.at < CACHE_MS) return hit.value as Promise<T>;
    const entry = { at: this.now().getTime(), value: load() };
    this.cache.set(key, entry);
    entry.value.catch(() => {
      if (this.cache.get(key) === entry) this.cache.delete(key);
    });
    return entry.value;
  }

  /** Loads wallets and categories together, because nearly everything needs both. */
  private snapshot(): Promise<Snapshot> {
    return this.cached('snapshot', async () => {
      const [wallets, categories] = await Promise.all([
        this.client.wallets(),
        this.client.categories(),
      ]);
      return {
        wallets: wallets.filter(isActive).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
        categories: categories.filter(isActive),
      };
    });
  }

  /** Wallets and categories by id. */
  private async lookup() {
    const { wallets, categories } = await this.snapshot();
    return {
      wallets: new Map(wallets.map((w) => [String(w.id), w])),
      categories: new Map(categories.map((c) => [String(c.id), c])),
    };
  }

  /** Converts a transaction to the form that is shown. */
  private toView(
    raw: RawTransaction,
    lookup: { wallets: Map<string, RawWallet>; categories: Map<string, RawCategory> },
  ): TransactionView {
    const wallet = lookup.wallets.get(String(raw.wallet_id));
    const category = lookup.categories.get(String(raw.category_id));
    return {
      id: raw.id,
      date: toLocal(raw.start_date, raw.offset, this.config.timezone),
      type: kindOf(raw),
      amount: round(Number(raw.amount)),
      currency: wallet?.currency ?? 'unknown',
      wallet: wallet?.name ?? String(raw.wallet_id),
      category: category?.name ?? null,
      note: raw.note || raw.description || null,
      ...(raw.foreign_currency && raw.foreign_amount != null
        ? {
            original: { amount: round(Number(raw.foreign_amount)), currency: raw.foreign_currency },
          }
        : {}),
      ...(raw.is_pending ? { pending: true as const } : {}),
    };
  }

  /** All active transactions, newest first. */
  private entries(): Promise<Entry[]> {
    return this.cached('entries', async () => {
      const [raws, lookup] = await Promise.all([this.client.transactions(), this.lookup()]);
      return raws
        .filter(isActive)
        .map((raw) => {
          const view = this.toView(raw, lookup);
          return { raw, view, day: view.date.slice(0, 10) };
        })
        .sort((a, b) => b.raw.start_date.localeCompare(a.raw.start_date));
    });
  }

  /** Transactions that match a filter, newest first. */
  private async filtered(filter: Filter): Promise<Entry[]> {
    const from = filter.from && assertDate(filter.from);
    const to = filter.to && assertDate(filter.to);
    if (from && to && from > to) {
      throw new SpendeeError(`The start date ${from} is after the end date ${to}.`);
    }
    const { wallets, categories } = await this.snapshot();
    const wallet = filter.wallet && pick(wallets, filter.wallet, 'wallet', true);
    const wanted = filter.category?.trim().toLowerCase();
    // Two categories may share a name (one income, one expense); a filter by name takes both.
    let categoryIds: Set<string> | undefined;
    if (wanted) {
      const exact = categories.filter((c) => c.name.trim().toLowerCase() === wanted);
      const found = exact.length ? exact : [pick(categories, wanted, 'category', true)];
      categoryIds = new Set(found.map((c) => String(c.id)));
    }
    const text = filter.text?.trim().toLowerCase();
    return (await this.entries()).filter(({ raw, view, day }) => {
      const size = Math.abs(view.amount);
      return (
        (!from || day >= from) &&
        (!to || day <= to) &&
        (!wallet || same(raw.wallet_id, wallet.id)) &&
        (!categoryIds || categoryIds.has(String(raw.category_id))) &&
        (!filter.type || view.type === filter.type) &&
        (!text || `${view.note ?? ''}\n${view.category ?? ''}`.toLowerCase().includes(text)) &&
        (filter.min_amount === undefined || size >= filter.min_amount) &&
        (filter.max_amount === undefined || size <= filter.max_amount)
      );
    });
  }
}

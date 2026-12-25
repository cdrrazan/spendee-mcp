import { describe, expect, it } from 'vitest';
import { SpendeeClient } from '../src/client.js';
import { SpendeeService } from '../src/service.js';
import { backend, NOW, testConfig } from './fake.js';

function setup(overrides = {}, api = backend()) {
  const config = testConfig(overrides);
  const service = new SpendeeService(new SpendeeClient(config, api.fetch), config, () => NOW);
  return { api, service, sent: (path: string) => api.calls.find((c) => c.path === path)?.body };
}

describe('reading', () => {
  it('leaves out deleted wallets', async () => {
    const wallets = await setup().service.wallets();
    expect(wallets.map((w) => w.name)).toEqual(['Cash', 'Savings', 'Travel', 'My Bank']);
  });

  it('searches newest first with paging', async () => {
    const { service } = setup();
    const first = await service.search({}, 3);
    expect(first).toMatchObject({ total: 7, next_offset: 3 });
    const last = await service.search({}, 3, 6);
    expect(last.next_offset).toBeUndefined();
    expect(last.transactions.map((t) => t.id)).toEqual([106]);
  });

  it('filters by local day, name, type, text and amount', async () => {
    const { service } = setup();
    const ids = async (filter: Parameters<typeof service.search>[0]) =>
      (await service.search(filter)).transactions.map((t) => t.id);
    expect(await ids({ from: '2026-03-01', to: '2026-03-01' })).toEqual([100]);
    expect(await ids({ to: '2026-02-28' })).toEqual([106]);
    expect(await ids({ wallet: 'trav' })).toEqual([103]);
    expect(await ids({ category: 'groceries', wallet: '1' })).toEqual([100, 106]);
    expect(await ids({ type: 'transfer' })).toHaveLength(2);
    expect(await ids({ text: 'SNACK' })).toEqual([100]);
    expect(await ids({ min_amount: 50, max_amount: 60 })).toEqual([106]);
    expect(await ids({ category: 'Other' })).toEqual([]);
    await expect(ids({ from: '2026-03-02', to: '2026-03-01' })).rejects.toThrow('after the end');
    await expect(ids({ wallet: 'nope' })).rejects.toThrow('Available: Cash (id 1)');
  });

  it('summarizes per currency, without transfers or rounding noise', async () => {
    const summary = await setup().service.summarize();
    expect(summary).toMatchObject({ from: '2026-03-01', to: '2026-03-15', transfers_excluded: 2 });
    const eur = summary.currencies.find((c) => c.currency === 'EUR');
    expect(eur).toMatchObject({ income: 1000, expense: 20.3, net: 979.7, count: 3 });
    expect(eur?.groups.map((g) => g.name)).toEqual(['Groceries', 'Coffee', 'Salary']);
    expect(summary.currencies.find((c) => c.currency === 'USD')?.expense).toBe(30);
  });

  it('groups by time in order', async () => {
    const summary = await setup().service.summarize({ from: '2026-02-01' }, 'month');
    const eur = summary.currencies.find((c) => c.currency === 'EUR');
    expect(eur?.groups.map((g) => [g.name, g.expense])).toEqual([
      ['2026-02', 55],
      ['2026-03', 20.3],
    ]);
  });

  it('computes budget progress in the currency of the budget', async () => {
    expect((await setup().service.budgets())[0]).toMatchObject({
      name: 'Food',
      window: { from: '2026-03-01', to: '2026-03-31' },
      spent: 20.1,
      remaining: 79.9,
      used_percent: 20.1,
      categories: ['Groceries'],
      other_currency_transactions_not_counted: 1,
    });
  });

  it('lists recurring transactions', async () => {
    expect(await setup().service.recurring()).toMatchObject([
      { repeat: 'every month', amount: -500, note: 'Rent', started: '2026-01-01', ends: null },
    ]);
  });
});

describe('writing', () => {
  it('drafts without sending, then sends the sign that the category implies', async () => {
    const { service, api, sent } = setup();
    const draft = await service.draftTransaction({
      amount: 4.5,
      category: 'coffee',
      wallet: 'Cash',
      note: 'Flat white',
      date: '2026-03-14',
    });
    expect(draft.preview).toMatchObject({
      amount: -4.5,
      type: 'expense',
      date: '2026-03-14 12:00',
    });
    expect(api.paths()).not.toContain('v1.5/wallet-create-transaction');
    expect(await draft.commit()).toMatchObject({ id: 500 });
    expect(sent('v1.5/wallet-create-transaction')).toMatchObject({
      wallet_id: 1,
      category_id: 11,
      amount: -4.5,
      start_date: '2026-03-14 11:00:00',
      offset: '+01:00',
      timezone: 'Europe/Prague',
    });
  });

  it('reads fresh data after a write', async () => {
    const { service, api } = setup();
    const reads = () => api.paths().filter((p) => p === 'v1.8/wallet-get-transactions').length;
    await service.search();
    const before = reads();
    await service.search();
    expect(reads()).toBe(before);
    await (await service.draftTransaction({ amount: 1, category: 'Salary', wallet: '1' })).commit();
    await service.search();
    expect(reads()).toBeGreaterThan(before);
  });

  it('uses the default wallet, and otherwise asks for one', async () => {
    const input = { amount: 1, category: 'Coffee' };
    await expect(setup().service.draftTransaction(input)).rejects.toThrow('Name the wallet');
    const { service } = setup({ defaultWallet: 'Savings' });
    expect((await service.draftTransaction(input)).preview.wallet).toBe('Savings');
  });

  it('refuses anything ambiguous or unsafe', async () => {
    const { service } = setup();
    const add = (input: object) =>
      service.draftTransaction({ amount: 1, category: 'Coffee', wallet: 'Cash', ...input });
    await expect(add({ amount: -5 })).rejects.toThrow('greater than zero');
    await expect(add({ category: 'Other' })).rejects.toThrow('More than one category');
    await expect(add({ category: 'Cof' })).rejects.toThrow('No category');
    await expect(add({ wallet: 'My Bank' })).rejects.toThrow('synced from a bank');
    expect((await add({ category: '14' })).preview.amount).toBe(1);
  });

  it('transfers only between different wallets of one currency', async () => {
    const { service, sent } = setup();
    const draft = (to_wallet: string) =>
      service.draftTransfer({ amount: 10, from_wallet: 'Cash', to_wallet });
    await expect(draft('Travel')).rejects.toThrow('EUR to USD');
    await expect(draft('Cash')).rejects.toThrow('two different');
    await (await draft('Savings')).commit();
    expect(sent('v1.5/transfer-funds')).toMatchObject({
      source_wallet_id: 1,
      destination_wallet_id: 2,
      user_id: 7,
      amount: '10',
    });
  });

  it('creates categories and wallets, but not duplicates', async () => {
    const { service } = setup();
    const category = await service.draftCategory({ name: 'Pets', type: 'expense', wallet: 'Cash' });
    expect(await category.commit()).toMatchObject({ id: 77, name: 'Pets' });
    await expect(
      service.draftCategory({ name: 'coffee', type: 'expense', wallet: 'Cash' }),
    ).rejects.toThrow('already');
    const wallet = await service.draftWallet({ name: 'Trip', currency: 'czk' });
    expect(await wallet.commit()).toMatchObject({ id: 6, currency: 'CZK' });
    await expect(service.draftWallet({ name: 'cash', currency: 'EUR' })).rejects.toThrow('already');
  });
});

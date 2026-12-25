// A fake Spendee, shaped like the replies recorded in https://github.com/dionysio/spendee.
// Plain JavaScript, because the end-to-end test also preloads it into the built CLI.

const ok = (result) => ({ version: 'v1', service: 'api.test', status: 'SUCCESS', result });

const wallets = () => [
  {
    id: 1,
    uuid: 'aaaa-1',
    name: 'Cash',
    balance: 100.5,
    currency: 'EUR',
    status: 'active',
    bank: null,
    order: 0,
  },
  {
    id: 2,
    uuid: 'aaaa-2',
    name: 'Savings',
    balance: 900,
    currency: 'EUR',
    status: 'active',
    bank: null,
    order: 1,
  },
  {
    id: 3,
    uuid: 'aaaa-3',
    name: 'Travel',
    balance: 50,
    currency: 'USD',
    status: 'active',
    bank: null,
    order: 2,
  },
  {
    id: 4,
    uuid: 'aaaa-4',
    name: 'My Bank',
    balance: 10,
    currency: 'EUR',
    status: 'active',
    bank: { id: 9 },
    order: 3,
  },
  {
    id: 5,
    uuid: 'aaaa-5',
    name: 'Old',
    balance: 0,
    currency: 'EUR',
    status: 'deleted',
    bank: null,
    order: 4,
  },
];

const categories = () => [
  { id: 10, name: 'Groceries', type: 'expense', status: 'active' },
  { id: 11, name: 'Coffee', type: 'expense', status: 'active' },
  { id: 12, name: 'Salary', type: 'income', status: 'active' },
  { id: 13, name: 'Other', type: 'expense', status: 'active' },
  { id: 14, name: 'Other', type: 'income', status: 'active' },
];

const tx = (id, start_date, wallet_id, category_id, amount, extra = {}) => ({
  id,
  start_date,
  wallet_id,
  category_id,
  amount,
  user_id: 7,
  offset: '+01:00',
  status: 'active',
  type: 'REGULAR',
  transfer_type: null,
  linked_transaction_id: null,
  note: null,
  hashtags: [],
  ...extra,
});

const transactions = () => [
  // 23:30 UTC on 28 February is already 1 March for someone at +01:00.
  tx(100, '2026-02-28 23:30:00', 1, 10, -20.1, { note: 'Midnight snack' }),
  tx(101, '2026-03-02 09:00:00', 1, 11, -0.2, { note: 'Espresso\u001b[31m' }),
  tx(102, '2026-03-05 09:00:00', 1, 12, 1000),
  tx(103, '2026-03-06 09:00:00', 3, 10, -30, { foreign_currency: 'JPY', foreign_amount: -4500 }),
  tx(104, '2026-03-07 09:00:00', 1, null, -200, { type: 'TRANSFER', linked_transaction_id: 105 }),
  tx(105, '2026-03-07 09:00:00', 2, null, 200, { type: 'TRANSFER', linked_transaction_id: 104 }),
  tx(106, '2026-02-10 09:00:00', 1, 10, -55),
  tx(107, '2026-03-08 09:00:00', 1, 10, -999, { status: 'deleted' }),
];

const budgets = () => [
  {
    id: 50,
    name: 'Food',
    limit: 100,
    currency: 'EUR',
    period: 'month',
    start_date: '2026-01-01',
    end_date: null,
    status: 'active',
    all_categories_selected: 0,
    all_users_selected: 1,
    all_wallets_selected: 1,
    categories: [10],
    users: [],
    wallets: [],
  },
];

const templates = () => [
  tx(60, '2026-01-01 09:00:00', 1, 13, -500, {
    repeat: 'every month',
    note: 'Rent',
    end_date: null,
  }),
];

/** Creates a fetch function. `pageCap` limits page sizes; `override` can answer a request itself. */
export function backend({ pageCap = Number.POSITIVE_INFINITY, override } = {}) {
  const calls = [];
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  const fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const form = init.headers?.['Content-Type']?.includes('urlencoded');
    const body = form
      ? Object.fromEntries(new URLSearchParams(init.body))
      : JSON.parse(init.body ?? 'null');
    const path = url.pathname.slice(1);
    const call = { url, path, method: init.method, headers: init.headers, body };
    calls.push(call);
    const custom = await override?.(call, calls);
    if (custom) return custom;

    if (path === 'v1/accounts:signInWithPassword') {
      return body.password === 'secret'
        ? json({ idToken: 'id', refreshToken: 'refresh-1' })
        : json({ error: { code: 400, message: 'INVALID_LOGIN_CREDENTIALS' } }, 400);
    }
    if (path === 'v1/token') {
      return json({
        access_token: 'access-1',
        refresh_token: body.refresh_token,
        expires_in: '3600',
      });
    }
    if (init.headers?.Authorization !== 'Bearer access-1') return json({ error: {} }, 401);
    switch (path) {
      case 'v3/auth/login':
        return json(ok({ device_uuid: 'device-1' }));
      case 'v1.4/user-get-profile':
        return json(
          ok({
            id: 7,
            email: 'fry@planetexpress.com',
            firstname: 'Phillip',
            lastname: 'Fry',
            type: 'premium',
            global_currency: 'EUR',
          }),
        );
      case 'v1/wallet-get-all':
        return json(ok(wallets()));
      case 'v1.6/get-all-user-categories':
        return json(ok(categories()));
      case 'v1.8/wallet-get-transactions':
        return json(
          ok(transactions().slice(body.offset, body.offset + Math.min(body.limit, pageCap))),
        );
      case 'v1.7/get-budgets':
        return json(ok(budgets()));
      case 'v1.8/get-transaction-templates':
        return json(ok(templates()));
      case 'v1.5/wallet-create-transaction':
        return json(ok({ id: 500 }));
      case 'v1.5/transfer-funds':
        return json(ok(true));
      case 'v1.4/wallet-create-category':
        return json(ok(77));
      case 'v1/wallet-create':
        return json(ok({ id: 6 }));
      default:
        return json({ error: { message: `No route for ${path}` } }, 404);
    }
  };
  return { fetch, calls, json, paths: () => calls.map((call) => call.path) };
}

<h1 align="center">
  <img src="docs/images/hero.svg" width="860" alt="spendee-mcp: ask your assistant where the money went, or ask your terminal">
</h1>

<p align="center">
  Your <a href="https://www.spendee.com">Spendee</a> finances in Claude, in other AI assistants, and in your terminal.
</p>

<p align="center">
  <a href="https://github.com/cdrrazan/spendee-mcp/actions/workflows/ci.yml"><img src="https://github.com/cdrrazan/spendee-mcp/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-4fb892.svg" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/node-22%2B-4fb892.svg" alt="Node.js 22 or newer">
  <a href="https://modelcontextprotocol.io"><img src="https://img.shields.io/badge/MCP-server-e9a23b.svg" alt="MCP server"></a>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#sign-in">Sign in</a> ·
  <a href="#add-it-to-your-assistant">Assistants</a> ·
  <a href="#in-the-terminal">Terminal</a> ·
  <a href="#tools-for-assistants">Tools</a> ·
  <a href="#settings">Settings</a> ·
  <a href="#privacy-and-security">Privacy</a>
</p>

> [!IMPORTANT]
> **Unofficial.** Not affiliated with or endorsed by Spendee. Spendee has no public API, so this project uses the
> private one of its web app, which can change without notice. Version 0.1 is tested against a simulated Spendee
> built from [recorded replies](https://github.com/dionysio/spendee), **not yet against a live account**. Those
> replies are from 2019 to 2021, so newer accounts may differ.
> Run `spendee doctor` first, compare a few numbers with the app, and please
> [report](https://github.com/cdrrazan/spendee-mcp/issues) what you find.

## Ask your assistant

<p align="center">
  <img src="docs/images/assistant.svg" width="760" alt="Example conversation. Question: where did my money go in March? Answer: 1,413.30 EUR spent, with a bar for each category and the change since February. Eating out grew the most, by 51.70 EUR.">
</p>

More to try:

- Am I on track with my food budget?
- Which subscriptions do I pay for?
- Log 4.50 for coffee from my Cash wallet.

## How it works

<p align="center">
  <img src="docs/images/how-it-works.svg" width="860" alt="An AI assistant over MCP, or you in a terminal, use spendee-mcp on your computer. It talks to Spendee over HTTPS.">
</p>

One program is both an [MCP](https://modelcontextprotocol.io) server and a command-line client. It runs on your
computer and talks directly to Spendee, with no server in between. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) has
the details.

## Install

You need [Node.js](https://nodejs.org) 22 or newer.

### Claude Code plugin

```bash
claude plugin marketplace add cdrrazan/spendee-mcp
```

```bash
claude plugin install spendee@spendee-mcp
```

Then run `/plugin configure spendee@spendee-mcp` in Claude Code to enter your account, or sign in from the terminal
as shown below.

### From source

The repository has a ready-made bundle, so there is nothing to build:

```bash
git clone https://github.com/cdrrazan/spendee-mcp.git
```

```bash
cd spendee-mcp && npm install --global ./plugin/server
```

This gives you the `spendee` command. Leave the folder where it is: npm links to it.

### From npm

Available once the first release is out:

```bash
npm install --global spendee-mcp
```

### Claude Desktop

Releases include `spendee-mcp.mcpb`. Download it from the
[releases page](https://github.com/cdrrazan/spendee-mcp/releases) and open it in Claude Desktop.

## Sign in

```bash
spendee login
```

This saves a session in `~/.config/spendee-mcp/credentials.json`, readable only by you. Your password is not saved.
`spendee logout` removes the session. The MCP server uses the same session.

You need a Spendee **password**. If you sign in to Spendee with Google, Apple or Facebook, try setting a password
with "Forgot password" in Spendee first.

## Add it to your assistant

`spendee setup` prints what each client needs. Add `--write` to edit the config of Claude Desktop or Cursor for you
(it keeps a backup).

```bash
spendee setup claude-code --local
```

Clients: `claude-code`, `claude-desktop`, `cursor`, `vscode`, `codex`. With `--local` the client runs the copy on
your computer. Without it, the client runs the npm package through `npx`.

Any other client works with this configuration, once the package is on npm:

```json
{
  "mcpServers": {
    "spendee": { "command": "npx", "args": ["-y", "spendee-mcp", "serve"] }
  }
}
```

## In the terminal

<p align="center">
  <img src="docs/images/terminal.svg" width="760" alt="Terminal: spendee summary prints expense, income and net for each category in March. Then spendee add shows a preview of a coffee, asks before saving, and prints Saved.">
</p>

| Command                                        | What it does                                     |
| ---------------------------------------------- | ------------------------------------------------ |
| `spendee`                                      | Interactive prompt, handy over SSH or on a phone |
| `spendee wallets`                              | Wallets and balances                             |
| `spendee tx --from 2026-01-01 -c Groceries`    | Find transactions                                |
| `spendee summary --by month --from 2026-01-01` | Totals for a period                              |
| `spendee budgets`                              | Budgets and what is left                         |
| `spendee recurring`                            | Repeating transactions                           |
| `spendee add 4.50 Coffee "Flat white" -w Cash` | Record an expense or income                      |
| `spendee transfer 100 Cash Savings`            | Move money between wallets                       |
| `spendee doctor`                               | Check the setup and the connection               |

`add` and `transfer` show a preview and ask before saving; `--yes` skips the question. `--json` gives output for
scripts. `spendee help` lists everything.

## Tools for assistants

| Tool                           | Purpose                                                  |
| ------------------------------ | -------------------------------------------------------- |
| `spendee_get_profile`          | Account, plan and main currency                          |
| `spendee_list_wallets`         | Wallets and balances                                     |
| `spendee_list_categories`      | Expense and income categories                            |
| `spendee_search_transactions`  | Search by date, wallet, category, type, text and amount  |
| `spendee_summarize`            | Totals by category, wallet, day, week, month or currency |
| `spendee_list_budgets`         | Budgets with progress                                    |
| `spendee_list_recurring`       | Scheduled and repeating transactions                     |
| `spendee_create_transaction` * | Record an expense or income                              |
| `spendee_create_transfer` *    | Transfer between wallets of the same currency            |
| `spendee_create_category` *    | Create a category                                        |
| `spendee_create_wallet` *      | Create a wallet                                          |

\* Only with `SPENDEE_ALLOW_WRITES=true`. Assistants are **read-only by default**. There is also a `monthly_review`
prompt.

Editing, deleting, and transfers between currencies are not supported.

## Settings

All are optional environment variables. [docs/CONFIGURATION.md](docs/CONFIGURATION.md) has every default.

| Variable                            | Meaning                                                                     |
| ----------------------------------- | --------------------------------------------------------------------------- |
| `SPENDEE_ALLOW_WRITES`              | `true` lets assistants create records. The terminal commands do not need it |
| `SPENDEE_DEFAULT_WALLET`            | Wallet for new transactions when none is named                              |
| `SPENDEE_TIMEZONE`                  | IANA time zone, such as `Europe/Prague`. Default: that of the computer      |
| `SPENDEE_EMAIL`, `SPENDEE_PASSWORD` | Sign in without a saved session                                             |
| `SPENDEE_REFRESH_TOKEN`             | Sign in with a session token                                                |
| `SPENDEE_CONFIG_DIR`                | Folder for `credentials.json`                                               |
| `SPENDEE_HTTP_TOKEN`                | Bearer token for HTTP, at least 16 characters                               |
| `SPENDEE_HTTP_ALLOWED_ORIGINS`      | Extra browser origins for HTTP, separated by commas                         |
| `SPENDEE_TIMEOUT_MS`                | Time limit for one request. Default: 30000                                  |

## Over HTTP and in Docker

For clients that connect by URL:

```bash
spendee serve --http --port 3333
```

It serves `http://127.0.0.1:3333/mcp` and requires a bearer token on every request. It prints a new token at each
start unless you set `SPENDEE_HTTP_TOKEN`. One server serves one Spendee account. Anyone with the token can read
your finances, so if you listen beyond your own computer (`--host 0.0.0.0`), put HTTPS or a VPN such as Tailscale in
front. Clients that only support OAuth, such as custom connectors on claude.ai, cannot use it.

```bash
docker build -t spendee-mcp .
```

```bash
docker run --rm -it -v spendee:/data spendee-mcp login
```

```bash
docker run --rm -i -v spendee:/data -e SPENDEE_TIMEZONE=Europe/Prague spendee-mcp
```

[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) covers HTTP in Docker and health checks.

## Good to know

- **Totals** are separate for each currency and leave out transfers between wallets.
- **Budget progress** is computed here, only from transactions in the currency of the budget. It can differ slightly
  from the app.
- **Fresh data:** results are reused for up to a minute.
- **Failed saves are never repeated automatically.** If the connection drops while saving, you are told to check
  first, so that nothing is recorded twice.
- **Bank wallets** are read-only.

## Privacy and security

There is no telemetry and no server in between. Your assistant's provider does see what the tools return, and that
includes your financial data. See [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md).

## Under the hood

| Part           | Built with                                                                                  |
| -------------- | ------------------------------------------------------------------------------------------- |
| Language       | TypeScript 7 on Node.js 22 or newer                                                         |
| MCP            | [@modelcontextprotocol/sdk](https://github.com/modelcontextprotocol/typescript-sdk) and Zod |
| Bundle         | esbuild, into one file without runtime dependencies                                         |
| Tests and lint | Vitest and Biome                                                                            |

<details>
<summary>Project structure</summary>

```text
src/              Terminal client, MCP server and Spendee client
test/             Tests, with a simulated Spendee
scripts/          Build, packaging and version sync
plugin/           Claude Code plugin (plugin/server is generated)
mcpb/             Claude Desktop bundle
server.json       MCP Registry entry
docs/             Architecture, configuration, deployment and publishing
```

</details>

## Contributing

Reports from real accounts are the most useful contribution now. See [CONTRIBUTING.md](CONTRIBUTING.md), and
[docs/PUBLISHING.md](docs/PUBLISHING.md) for releases.

## Contact

Rajan: [github@rajan.dev](mailto:github@rajan.dev), Twitter [@cdrrazan](https://twitter.com/cdrrazan)

## Credits and license

Knowledge of the private API comes from [dionysio/spendee](https://github.com/dionysio/spendee) (MIT).
Released under the [MIT License](LICENSE). Spendee is a trademark of its owner.

# Contributing

Thank you for helping. By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md), and you agree that your
contributions are released under the [MIT License](LICENSE).

## Ways to help

- **Try it with a real account** and report what `spendee doctor` says. This is the most useful thing right now.
- Report a bug or suggest an idea in the [issues](https://github.com/cdrrazan/spendee-mcp/issues).
- Send a pull request. For larger changes, open an issue first.

Never post passwords, tokens, `credentials.json`, or real financial data. Replace names, notes, ids and amounts with
made-up ones.

## Setup

You need Node.js 22.12 or newer, because the test runner does not start on older versions. With nvm, `nvm install`
picks the version in `.nvmrc`.

```bash
npm ci
```

```bash
npm run check
```

`check` runs the linter, the type checker, the build and the tests. `npm run format` fixes formatting.

To try your build:

```bash
node dist/cli.js doctor
```

To try it as a plugin:

```bash
claude --plugin-dir ./plugin
```

## Layout

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the parts work together.

| Path                                            | Role                                                          |
| ----------------------------------------------- | ------------------------------------------------------------- |
| `src/client.ts`                                 | HTTP calls to the private API of Spendee, sign-in and retries |
| `src/service.ts`                                | Names, filters, totals, budgets, and checks before saving     |
| `src/server.ts`                                 | MCP tools and prompt                                          |
| `src/http.ts`                                   | HTTP transport                                                |
| `src/cli.ts`, `src/terminal.ts`, `src/setup.ts` | Terminal client                                               |
| `plugin/`                                       | Claude Code plugin. `plugin/server` is generated              |
| `mcpb/`, `server.json`                          | Claude Desktop bundle and MCP Registry entry                  |
| `test/backend.mjs`                              | Simulated Spendee for the tests                               |

`npm run build` also refreshes `plugin/server`. Commit it: CI fails when it is out of date.

## Rules for changes

- Do not guess endpoints or fields. In the pull request, say how you learned them.
- Never retry a request that creates something.
- Tools that change data need `SPENDEE_ALLOW_WRITES` and correct annotations.
- Never add amounts in different currencies.
- Treat everything from Spendee as untrusted text.
- Give every file, export and non-obvious helper a `/** */` comment that says what the code cannot say itself.
- Cover changed behavior with tests that need no network.
- Keep commits small, with messages in the style of `fix: read budgets without an end date`.

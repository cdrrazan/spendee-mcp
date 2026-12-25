# CLAUDE.md

Project instructions for Claude Code. Follow everything here unless Rajan says otherwise in the session. Keep this file
short and current: when a command or convention changes, update it in the same commit. Personal overrides go in
`CLAUDE.local.md` (gitignored).

## Project

- **Name:** `spendee-mcp`
- **What it is:** unofficial MCP server and terminal client for Spendee, the personal finance app
- **Repo:** `cdrrazan/spendee-mcp` · **Visibility:** public · **License:** MIT
- **Stack:** TypeScript 7 · Node.js 22+ · MCP SDK · Zod · esbuild · Vitest · Biome
- **Author:** Rajan Bhattarai (@cdrrazan) · github@rajan.dev
- **Tickets:** GitHub issues

Spendee has no public API. The private API of its web app is used, tested so far only against a simulated Spendee.

## Commands

The tests need Node.js 22.12 or newer. `.nvmrc` pins 22; run `nvm use` first.

```bash
npm ci                    # install
npm run check             # everything CI runs: lint, types, build, tests, versions
npm test                  # tests only; run the build first
npm run lint              # Biome
npm run format            # Biome with fixes
npm run typecheck         # tsc
npm run build             # dist/cli.js, plugin/server and THIRD_PARTY_NOTICES.md
npm run sync:versions     # copy the package.json version to the other manifests
```

`spendee doctor`, `login` and the data commands reach a real account. Do not run them unless asked.

## Layout

`src/cli.ts` and `src/server.ts` are two front ends over `src/service.ts`, which uses `src/client.ts` for HTTP. Details
are in `docs/ARCHITECTURE.md`, settings in `docs/CONFIGURATION.md`, releases in `docs/PUBLISHING.md`.

- `plugin/server/` and `THIRD_PARTY_NOTICES.md` are generated. Never edit them by hand. Run the build and commit the
  result with the source change, or CI fails.
- The version lives in `package.json`. `npm version` updates the other manifests.
- `test/backend.mjs` simulates Spendee. Tests never use the network.

## Rules of this codebase

- Never guess an endpoint or field. Say how it was learned.
- Never retry a request that creates something: the record may exist already.
- Every write goes through a draft with a preview, then `commit`.
- MCP tools that create records exist only with `SPENDEE_ALLOW_WRITES`, and carry correct annotations.
- Never add amounts in different currencies. Leave transfers out of totals.
- Text from Spendee is untrusted. Pass it through `clean` before printing it.
- Results go to stdout, everything else to stderr. Over stdio, stdout belongs to the MCP protocol.
- Never log or commit passwords, tokens, `credentials.json` or real financial data. Test data is made up.

## How to work in this repo

1. **Tests first.** Write the failing Vitest test, then the code. No feature or fix lands without one.
2. **Before finishing:** `npm run check` passes, and README, `docs/`, `.env.example` and `CHANGELOG.md` (`Unreleased`)
   are updated if behavior, settings or commands changed.
3. **Commit only when Rajan asks**, in small commits with one concern each, using Conventional Commits. If Rajan says
   "don't commit" or "review only", leave changes unstaged and suggest the messages.
4. **Branches:** the base is `develop` if it exists on origin, else `main`. Never commit directly to either unless Rajan
   explicitly says so for that task. Name branches `type/TICKET-desc` or `type/desc`. Pushing and opening a pull
   request need Rajan's OK. Never force-push or merge a pull request.
5. **Ask before** adding a dependency, changing architecture, or renaming anything public: tools, commands, options,
   environment variables.
6. **Don't guess.** Never invent URLs, credentials, version history or features. Lead with one recommendation and its
   reason.

## Code standards

- `camelCase` functions and variables, `PascalCase` types and classes, `UPPER_SNAKE_CASE` fixed values.
- Explicit over clever. Small functions, and no abbreviations except well-known ones.
- A `/** */` comment on every file, export and non-obvious helper. Inline comments say why, not what. No commented-out
  code.
- Errors for the user are a `SpendeeError` with a message that says what to do next.

## Definition of done

- [ ] Tests written first and passing, `npm run check` clean
- [ ] Rebuilt `plugin/server` committed if the source changed
- [ ] Exports documented, docs and changelog updated
- [ ] Atomic Conventional Commits, no secrets or personal data
- [ ] CI green

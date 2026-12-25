# Architecture

One bundle, `dist/cli.js`, is the terminal client and the MCP server. Both use the same service, so they give the same
answers.

```mermaid
flowchart LR
  A[MCP client] -->|stdio| S[server.ts<br>tools and prompt]
  A -->|HTTP| H[http.ts<br>bearer token] --> S
  U[You] --> C[cli.ts<br>commands and shell]
  S --> V[service.ts<br>names, filters, totals,<br>checks before saving]
  C --> V
  V --> K[client.ts<br>sign-in, retries, formats]
  K --> G[Google sign-in]
  K --> P[api.spendee.com]
```

## Sign-in

`spendee login` exchanges the password for a refresh token and saves only that token. Access tokens stay in memory.

```mermaid
sequenceDiagram
  participant C as client.ts
  participant G as Google sign-in
  participant S as api.spendee.com
  C->>G: email and password (login only)
  G-->>C: refresh token, saved to disk
  C->>G: refresh token
  G-->>C: access token, valid for about an hour
  C->>S: v3/auth/login
  S-->>C: device id
  C->>S: requests with the access token and device id
```

When Spendee refuses a session, the client signs in again once. Older endpoints refuse with HTTP 200 and
`"service": "api.unauthorized"` instead of 401, and answer the same way for paths that do not exist.

## Saving

Every write has two steps. The service first builds a draft, which checks names, wallet and currency and holds a
preview. Only `commit` sends it. The terminal shows the preview and asks, and tools offer it as `dry_run`.

Reads are tried up to three times. Writes are sent once: when the reply is lost, the record may exist, so the error says
to check first.

## Reading

- **Paging** ends at a page with nothing new. A short page proves nothing, because the server may cap page sizes.
- **Filters and totals** run locally on all transactions. Wallets, categories and transactions are reused for up to a
  minute, and dropped after every write.
- **Dates:** Spendee stores UTC with the local offset. A transaction counts on the calendar day where it was recorded.
- **Money:** totals are kept for each currency. Transfers are left out.

## Packages

`npm run build` writes `dist/cli.js` for npm and Docker, and copies it to `plugin/server` for the Claude Code plugin
and the Claude Desktop bundle. The plugin copy is committed, so that the plugin runs from a Git checkout without an
install step.

# Security

## Report a vulnerability

Please do not open a public issue. Email [github@rajan.dev](mailto:github@rajan.dev) with a description, the steps to
reproduce it, and the version. Do not include real financial data. Fixes go into the latest version; older versions
are not maintained.

## How it is built

- **Credentials.** `spendee login` saves a refresh token, not the password, in a file that only you can read. The file
  is not encrypted, so anyone who can read your files can use it. `spendee logout` deletes it from the computer. To
  end the session everywhere, change your Spendee password.
- **Network.** Requests go only to `api.spendee.com` and to the two Google services that Spendee uses for sign-in
  (`identitytoolkit.googleapis.com`, `securetoken.googleapis.com`). HTTPS is required and redirects are refused.
- **Read-only by default.** Assistants can create records only with `SPENDEE_ALLOW_WRITES=true`. No tool edits or
  deletes records.
- **HTTP mode.** It listens on the local computer by default, and every request needs a bearer token. It does not
  provide HTTPS itself.
- **Prompt injection.** Notes from banks and shared wallets are text that others wrote. The server tells the assistant
  to treat them as data, but no such instruction is a guarantee. Keep writes off when you do not need them, and keep
  the confirmation of your MCP client on.

The Firebase web key in `src/config.ts` is not a secret. It identifies the Spendee web app, and every visitor of that
app receives it.

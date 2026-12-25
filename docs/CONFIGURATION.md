# Configuration

Every setting is an optional environment variable. `src/config.ts` reads and checks most of them, and `src/cli.ts`
reads the two for HTTP. Blank values and unexpanded `${...}` templates count as unset.

`spendee doctor` shows the API address, time zone, sign-in source and write setting in use.

## Sign-in

| Variable                | Default | Meaning                                             |
| ----------------------- | ------- | --------------------------------------------------- |
| `SPENDEE_REFRESH_TOKEN` | none    | Sign in with a session token                        |
| `SPENDEE_EMAIL`         | none    | Sign in with a password, together with the next one |
| `SPENDEE_PASSWORD`      | none    | Used exactly as given, including spaces             |

These variables take priority over the session that `spendee login` saves. Without them, that session is used.

## Behavior

| Variable                 | Default                   | Meaning                                                   |
| ------------------------ | ------------------------- | --------------------------------------------------------- |
| `SPENDEE_ALLOW_WRITES`   | off                       | `1`, `true`, `yes` or `on` lets assistants create records |
| `SPENDEE_DEFAULT_WALLET` | the only manual wallet    | Wallet for new transactions when none is named            |
| `SPENDEE_TIMEZONE`       | time zone of the computer | IANA name, such as `Europe/Prague`                        |
| `SPENDEE_TIMEOUT_MS`     | `30000`                   | Time limit for one request, in milliseconds               |

With several manual wallets and no default, you have to name one. The terminal commands can always save, whatever
`SPENDEE_ALLOW_WRITES` says.

## HTTP server

| Variable                       | Default              | Meaning                                          |
| ------------------------------ | -------------------- | ------------------------------------------------ |
| `SPENDEE_HTTP_TOKEN`           | random at each start | Bearer token for clients, at least 16 characters |
| `SPENDEE_HTTP_ALLOWED_ORIGINS` | none                 | Extra browser origins, separated by commas       |

The address comes from the options `--host` (default `127.0.0.1`) and `--port` (default `3333`). Browser pages from
this computer are always allowed. See [DEPLOYMENT.md](DEPLOYMENT.md).

## Files

| Variable             | Default                 | Meaning                       |
| -------------------- | ----------------------- | ----------------------------- |
| `SPENDEE_CONFIG_DIR` | `~/.config/spendee-mcp` | Folder for `credentials.json` |

Without `SPENDEE_CONFIG_DIR`, the folder is `spendee-mcp` inside `XDG_CONFIG_HOME` if that is set, then inside
`APPDATA` on Windows, and otherwise inside `~/.config`.

## For development

| Variable               | Default                        | Meaning                                                  |
| ---------------------- | ------------------------------ | -------------------------------------------------------- |
| `SPENDEE_API_URL`      | `https://api.spendee.com`      | Other API address. HTTPS is required except on localhost |
| `SPENDEE_FIREBASE_KEY` | the key of the Spendee web app | Public key that identifies the app at Google sign-in     |
| `DEBUG`                | off                            | Any value prints the stack trace of unexpected errors    |

# Deployment

Most people do not need this: over stdio, the MCP client starts the server itself. Run it as a service only for
clients that connect by URL.

One server serves one Spendee account. Anyone with the bearer token can read its finances, and can create records if
`SPENDEE_ALLOW_WRITES` is on.

## Docker

The `Dockerfile` builds the bundle and runs it as the unprivileged user `node`. The session is kept in `/data`, so
mount a volume there.

Build the image:

```bash
docker build -t spendee-mcp .
```

Sign in once. This saves the session in the volume:

```bash
docker run --rm -it -v spendee:/data spendee-mcp login
```

Serve over HTTP, reachable only from this computer. Set `SPENDEE_HTTP_TOKEN` in your shell first, with at least 16
characters:

```bash
docker run --rm -p 127.0.0.1:3333:3333 -v spendee:/data -e SPENDEE_HTTP_TOKEN \
  spendee-mcp serve --http --host 0.0.0.0
```

Inside the container the server has to listen on `0.0.0.0`. The `-p` option decides who can reach it.

A container uses UTC unless told otherwise, so set `SPENDEE_TIMEZONE` to get the right calendar days.

## Endpoints

| Path      | Use                                                          |
| --------- | ------------------------------------------------------------ |
| `/mcp`    | MCP over stateless Streamable HTTP. Needs the bearer token   |
| `/health` | Answers `{"status":"ok"}` without a token, for health checks |

## Beyond your own computer

The server does not provide HTTPS. Put a reverse proxy with HTTPS or a VPN such as Tailscale in front, and keep the
token secret. See [SECURITY.md](../SECURITY.md) for the security model and [CONFIGURATION.md](CONFIGURATION.md) for
all settings.

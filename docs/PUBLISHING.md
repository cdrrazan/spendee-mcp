# Publishing

## Claude Code marketplace

Nothing to do. The repository is its own marketplace, so what is on `main` is what
`claude plugin marketplace add cdrrazan/spendee-mcp` offers. Users get an update when the version in `plugin.json`
changes.

## GitHub Releases, npm and MCP Registry

A version tag always creates a GitHub release with the Claude Desktop bundle. npm and the MCP Registry are skipped
until the repository secret `NPM_TOKEN` exists. To publish a version there later, add the secret and run its release
workflow again.

To set up npm, one time: create a granular npm access token that can publish, and save it as the repository secret `NPM_TOKEN`. The
MCP Registry needs no secret, because GitHub proves who owns `io.github.cdrrazan/*`. After the first release you can
switch to [trusted publishing](https://docs.npmjs.com/trusted-publishers) and delete the token.

For each release, update `CHANGELOG.md`, commit it, and then:

```bash
npm version minor
```

```bash
git push --follow-tags
```

`npm version` also updates the other manifests and the plugin bundle. The tag starts `release.yml`, which can be run
again safely if a step fails. For the very first release, 0.1.0 is already the version, so tag it directly:

```bash
git tag -a v0.1.0 -m v0.1.0 && git push origin v0.1.0
```

## Anthropic's plugin directory

Submit the `plugin` folder at <https://claude.ai/directory/manage>. This needs a paid Claude plan. Check it first:

```bash
claude plugin validate ./plugin --profile directory --strict
```

## Other lists

Directories such as Glama, Smithery, PulseMCP and mcp.so accept a repository URL. Several also import from the MCP
Registry. The `Dockerfile` serves those that build a container.

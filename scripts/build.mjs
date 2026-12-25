// Bundles the CLI into one file, which npm, the Claude plugin, the MCPB bundle and Docker all use.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
rmSync('dist', { recursive: true, force: true });
const { metafile } = await build({
  entryPoints: ['src/cli.ts'],
  outfile: 'dist/cli.js',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  minifySyntax: true,
  minifyWhitespace: true,
  legalComments: 'none',
  metafile: true,
  define: { __VERSION__: JSON.stringify(pkg.version) },
  // Bundled CommonJS packages expect a require function.
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
});

// Only packages whose code is in the bundle need a notice.
const used = new Set();
for (const [path, { bytesInOutput }] of Object.entries(metafile.outputs['dist/cli.js'].inputs)) {
  const match = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(path);
  if (match && bytesInOutput > 0) used.add(match[1]);
}
const notices = [...used].sort().map((dir) => {
  const { name, version, license } = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8'));
  const file = readdirSync(dir).find((entry) => /^licen[cs]e/i.test(entry));
  const text = file ? readFileSync(`${dir}/${file}`, 'utf8').replace(/\r/g, '').trim() : license;
  return `## ${name} ${version} (${license})\n\n\`\`\`text\n${text}\n\`\`\`\n`;
});
const document = `# Third-party notices\n\nThe published bundle contains code from these packages.\n\n${notices.join('\n')}`;
writeFileSync('THIRD_PARTY_NOTICES.md', document);

// The plugin carries its own copy, so that it runs straight from a Git checkout.
if (existsSync('plugin')) {
  mkdirSync('plugin/server', { recursive: true });
  writeFileSync('plugin/server/cli.js', readFileSync('dist/cli.js'));
  const { name, version, license, type, engines } = JSON.parse(
    readFileSync('package.json', 'utf8'),
  );
  const bin = { 'spendee-mcp': 'cli.js', spendee: 'cli.js' };
  writeFileSync(
    'plugin/server/package.json',
    `${JSON.stringify({ name, version, private: true, license, type, engines, bin }, null, 2)}\n`,
  );
  writeFileSync('plugin/server/THIRD_PARTY_NOTICES.md', document);
}

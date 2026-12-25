// Copies the version in package.json to the other manifests. With --check it only compares.
import { readFileSync, writeFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const check = process.argv.includes('--check');
const files = ['server.json', 'mcpb/manifest.json', 'plugin/.claude-plugin/plugin.json'];

let stale = false;
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  // Only release versions are plain x.y.z strings; manifest_version is not.
  const next = text.replace(/("version": )"[^"]*"/g, `$1"${version}"`);
  if (next === text) continue;
  if (check) {
    stale = true;
    console.error(`${file} does not have version ${version}. Run "npm run sync:versions".`);
  } else {
    writeFileSync(file, next);
    console.log(`${file}: ${version}`);
  }
}
if (stale) process.exit(1);

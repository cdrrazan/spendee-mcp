// Packs a one-click bundle for Claude Desktop into build/spendee-mcp.mcpb. Run the build first.
import { execFileSync } from 'node:child_process';
import { cpSync, rmSync } from 'node:fs';

const stage = 'build/mcpb';
rmSync(stage, { recursive: true, force: true });
cpSync('mcpb/manifest.json', `${stage}/manifest.json`);
cpSync('plugin/server', `${stage}/server`, { recursive: true });
cpSync('plugin/.claude-plugin/icon.png', `${stage}/icon.png`);
cpSync('LICENSE', `${stage}/LICENSE`);
execFileSync(
  'npx',
  ['--yes', '@anthropic-ai/mcpb@2.1.2', 'pack', stage, 'build/spendee-mcp.mcpb'],
  { stdio: 'inherit', shell: process.platform === 'win32' },
);

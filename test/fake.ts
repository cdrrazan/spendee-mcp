import { type Config, loadConfig } from '../src/config.js';
import { backend } from './backend.mjs';

export { backend };

export const NOW = new Date('2026-03-15T10:00:00Z');

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    ...loadConfig({
      SPENDEE_EMAIL: 'fry@planetexpress.com',
      SPENDEE_PASSWORD: 'secret',
      SPENDEE_TIMEZONE: 'Europe/Prague',
      SPENDEE_CONFIG_DIR: '/nonexistent/spendee-mcp-test',
    }),
    ...overrides,
  };
}

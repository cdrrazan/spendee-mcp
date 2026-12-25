import { backend } from './backend.mjs';

globalThis.fetch = backend().fetch;

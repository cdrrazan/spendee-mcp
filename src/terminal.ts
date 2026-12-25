/** Terminal output, questions and command-line splitting. */

import { createInterface, type Interface } from 'node:readline';
import { Writable } from 'node:stream';

/** Removes control characters, so that text from Spendee cannot drive the terminal. */
export const clean = (value: unknown) =>
  String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '');

/** Formats an amount with the usual number of decimals of its currency. */
export function money(amount: number, currency: string): string {
  let digits = 2;
  try {
    digits =
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
        .maximumFractionDigits ?? 2;
  } catch {
    // Not an ISO code, for example a crypto currency: show more digits.
    digits = 8;
  }
  const number = new Intl.NumberFormat('en', {
    minimumFractionDigits: Math.min(digits, 2),
    maximumFractionDigits: digits,
  }).format(amount);
  return `${number} ${currency}`;
}

/** One column of a {@link table}. */
export interface Column<T> {
  title: string;
  value: (row: T) => unknown;
  right?: boolean;
}

/** Lays out rows in aligned columns. */
export function table<T>(rows: T[], columns: Column<T>[]): string {
  const cells = [
    columns.map((c) => c.title),
    ...rows.map((row) => columns.map((c) => clean(c.value(row)))),
  ];
  const width = (text: string) => [...text].length;
  const widths = columns.map((_, i) => Math.max(...cells.map((line) => width(line[i] ?? ''))));
  return cells
    .map((line) =>
      line
        .map((cell, i) => {
          const gap = ' '.repeat((widths[i] ?? 0) - width(cell));
          return columns[i]?.right ? gap + cell : cell + gap;
        })
        .join('  ')
        .trimEnd(),
    )
    .join('\n');
}

/** Splits a line the way a shell does, with single quotes, double quotes and backslashes. */
export function splitArgs(line: string): string[] {
  const args: string[] = [];
  let current: string | undefined;
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const char = line[i] as string;
    if (char === '\\' && quote !== "'" && i + 1 < line.length) {
      current = (current ?? '') + line[++i];
    } else if (quote) {
      if (char === quote) quote = '';
      else current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      current ??= '';
    } else if (/\s/.test(char)) {
      if (current !== undefined) args.push(current);
      current = undefined;
    } else {
      current = (current ?? '') + char;
    }
  }
  if (quote) throw new Error(`Missing closing ${quote}`);
  if (current !== undefined) args.push(current);
  return args;
}

/** Asks questions on stderr, which keeps stdout clean for piping. */
export class Prompter {
  private muted = false;
  private readonly rl: Interface;
  private readonly lines: string[] = [];
  private waiting?: (line: string | undefined) => void;
  private closed = false;

  constructor() {
    const output = new Writable({
      write: (chunk, _encoding, done) => {
        if (!this.muted) process.stderr.write(chunk);
        done();
      },
    });
    this.rl = createInterface({
      input: process.stdin,
      output,
      terminal: Boolean(process.stdin.isTTY),
    });
    this.rl.on('line', (line) => {
      // Readline remembers every line for the up arrow. A password must not stay there.
      if (this.muted) (this.rl as Interface & { history?: string[] }).history?.shift();
      const waiting = this.waiting;
      this.waiting = undefined;
      if (waiting) waiting(line);
      else this.lines.push(line);
    });
    this.rl.on('SIGINT', () => this.rl.close());
    this.rl.on('close', () => {
      this.closed = true;
      this.waiting?.(undefined);
    });
  }

  /** Resolves to undefined at end of input or on Ctrl+C. */
  async ask(question: string, options: { hidden?: boolean } = {}): Promise<string | undefined> {
    this.rl.setPrompt(question);
    if (!this.closed) this.rl.prompt();
    this.muted = Boolean(options.hidden);
    try {
      if (this.lines.length) return this.lines.shift();
      if (this.closed) return undefined;
      return await new Promise((resolve) => {
        this.waiting = resolve;
      });
    } finally {
      if (this.muted) process.stderr.write('\n');
      this.muted = false;
    }
  }

  /** Stops reading, which lets the program end. */
  close() {
    this.rl.close();
  }
}

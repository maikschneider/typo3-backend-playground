// G12 spike: the key function of client/replay.js for build.ts, evaluated from the same file so both sides agree.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

runInThisContext(readFileSync(join(import.meta.dirname, 'client', 'replay.js'), 'utf8'));
// biome-ignore lint/suspicious/noExplicitAny: spike
const replay = (globalThis as any).G12Replay as {
  keyOf: (method: string, pathname: string, search: string, prefix: string) => string;
};

export const keyOf = replay.keyOf;

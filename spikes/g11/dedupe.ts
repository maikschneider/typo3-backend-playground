// G11 spike: keeps the last response per request in the HAR (the state after sudo mode was granted, not the
// "verify with password" answer before it) and writes it unzipped next to its attached bodies.
// `node spikes/g11/dedupe.ts <13|14>` → rec-v<major>/har/har.har
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const major = Number(process.argv[2]);
const rec = join(import.meta.dirname, `rec-v${major}`);
const dir = join(rec, 'har');
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir);
spawnSync('unzip', ['-q', '-o', join(rec, 'backend.har.zip'), '-d', dir], { stdio: 'inherit' });
interface Entry {
  request: { method: string; url: string; postData?: { text?: string } };
  response: { status: number };
}
const har = JSON.parse(readFileSync(join(dir, 'har.har'), 'utf8')) as { log: { entries: Entry[] } };
const last = new Map<string, Entry>();
for (const entry of har.log.entries) {
  // Keep redirects/sudo answers only when nothing better came later for the same request
  last.set(`${entry.request.method} ${entry.request.url} ${entry.request.postData?.text ?? ''}`, entry);
}
const before = har.log.entries.length;
har.log.entries = [...last.values()];
writeFileSync(join(dir, 'har.har'), JSON.stringify(har));
console.log(`${before} entries → ${har.log.entries.length} unique requests`);

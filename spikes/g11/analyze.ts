// G11 spike: classifies replay failures. A request that the HAR has but that was aborted is a cancelled load (the
// frame moved on while the slower replay still served it); only errors and requests missing from the HAR count.
// `node spikes/g11/analyze.ts <13|14> <unzipped har.har>`
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ModuleResult } from './visit.ts';

const major = Number(process.argv[2]);
const har = JSON.parse(readFileSync(process.argv[3] ?? '', 'utf8')) as {
  log: { entries: { request: { method: string; url: string }; response: { status: number } }[] };
};
const short = (url: string) => url.replace(/^https?:\/\/[^/]+/, '').replace(/token=[0-9a-f]+/g, 'token=…').slice(0, 160);
const recorded = new Set(har.log.entries.map((entry) => `${entry.request.method} ${short(entry.request.url)}`));
const dir = import.meta.dirname;
const replay = JSON.parse(readFileSync(join(dir, `out-v${major}`, 'replay.json'), 'utf8')) as ModuleResult[];
const baseline = JSON.parse(readFileSync(join(dir, `rec-v${major}`, 'baseline.json'), 'utf8')) as ModuleResult[];

const real = (lines: string[], base: string[] = []) =>
  lines.filter((line) => {
    if (base.includes(line)) return false;
    const aborted = /^(GET|POST) (\S+) net::ERR_ABORTED/.exec(line);
    return !(aborted && recorded.has(`${aborted[1]} ${aborted[2]}`));
  });
let clean = 0;
let probesClean = 0;
let probes = 0;
const issues: Record<string, string[]> = {};
for (const result of replay) {
  const base = baseline.find((entry) => entry.module === result.module);
  const added = [...real(result.errors, base?.errors), ...real(result.failed, base?.failed)];
  if (added.length === 0) clean++;
  else issues[result.module] = added;
  result.probes.forEach((probe, index) => {
    probes++;
    const p = [...real(probe.errors, base?.probes[index]?.errors), ...real(probe.failed, base?.probes[index]?.failed)];
    if (p.length === 0) probesClean++;
    else issues[`${result.module} → ${probe.href}`] = p;
  });
}
writeFileSync(join(dir, `out-v${major}`, 'issues.json'), JSON.stringify(issues, null, 2));
console.log(`TYPO3 ${major}: modules clean ${clean}/${replay.length}, probes clean ${probesClean}/${probes}`);
for (const [key, lines] of Object.entries(issues)) console.log(`  ${key}\n    ${lines.slice(0, 3).join('\n    ')}`);

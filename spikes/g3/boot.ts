// Boots a styleguide instance for the G3 spike and leaves it running; writes url + password (0600) to state-v<major>.json.
import { spawnSync } from 'node:child_process';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Instance } from '../../snapshot/instance.ts';

const major = Number(process.argv[2]) as 13 | 14;
const tag = major === 13 ? 'v13.4.39' : 'v14.3.11';
const log = (line: string) => console.log(`[g3 ${major}] ${line}`);
const instance = new Instance({ major, tag, docker: true, port: 18100 + major, log, name: 'g3' });
if (process.argv[3] === 'stop') {
  instance.stop();
  process.exit(0);
}
instance.prepare();
instance.start();
instance.install();
await instance.serve();
const php = `$f = glob('var/sqlite/*.sqlite')[0]; $p = new PDO('sqlite:'.$f); $r = []; foreach (['tx_styleguide_required','tx_styleguide_elements_basic','tx_styleguide_elements_select'] as $t) { $r[$t] = $p->query("SELECT uid, pid FROM $t WHERE sys_language_uid = 0 AND deleted = 0 ORDER BY uid LIMIT 1")->fetch(PDO::FETCH_ASSOC); } echo json_encode($r);`;
const result = spawnSync('docker', ['exec', `probe-g3-${major}`, 'php8.3', '-r', php], { encoding: 'utf8' });
const file = join(import.meta.dirname, `state-v${major}.json`);
writeFileSync(file, JSON.stringify({ url: instance.url, password: instance.adminPassword, records: JSON.parse(result.stdout) }));
chmodSync(file, 0o600);
log(`ready: ${instance.url} ${result.stdout}`);

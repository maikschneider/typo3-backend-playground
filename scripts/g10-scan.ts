// Gate G10: evaluates every core config file the playground reads in TYPO3 checkouts.
// Usage: node scripts/g10-scan.ts <typo3-checkout>...
import { globSync } from 'node:fs';
import { readPhpConfig } from '../src/project/php-config.ts';

const patterns = [
  'typo3/sysext/*/Configuration/JavaScriptModules.php',
  'typo3/sysext/*/Configuration/Backend/Modules.php',
  'typo3/sysext/*/Configuration/Backend/AjaxRoutes.php',
];

const checkouts = process.argv.slice(2);
if (checkouts.length === 0) {
  console.error('Usage: node scripts/g10-scan.ts <typo3-checkout>...');
  process.exit(2);
}

let failures = 0;
for (const checkout of checkouts) {
  for (const pattern of patterns) {
    const files = globSync(pattern, { cwd: checkout }).sort();
    let entries = 0;
    for (const file of files) {
      try {
        const config = await readPhpConfig(`${checkout}/${file}`);
        const imports = pattern.endsWith('JavaScriptModules.php') ? (config as { imports?: object }).imports : config;
        entries += Object.keys(imports ?? {}).length;
      } catch (error) {
        failures++;
        console.log(`FAIL ${(error as Error).message}`);
      }
    }
    console.log(`${checkout} ${pattern}: ${files.length} files, ${entries} top-level entries`);
  }
}
console.log(failures === 0 ? 'G10 scan: all files evaluated' : `G10 scan: ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;

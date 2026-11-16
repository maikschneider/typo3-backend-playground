import { existsSync, readdirSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';
import { type Browser, chromium } from 'playwright-core';

export const installCommand = 'npx playwright-core install chromium';

export class NoBrowserError extends Error {}

function playwrightCacheDirs(): string[] {
  const dirs = [];
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) dirs.push(process.env.PLAYWRIGHT_BROWSERS_PATH);
  if (platform() === 'darwin') dirs.push(join(homedir(), 'Library/Caches/ms-playwright'));
  else if (platform() === 'win32') dirs.push(join(process.env.LOCALAPPDATA ?? homedir(), 'ms-playwright'));
  else dirs.push(join(homedir(), '.cache/ms-playwright'));
  return dirs;
}

/** Chromium binaries downloaded by any Playwright version, newest revision first. */
function cachedChromiums(): string[] {
  const binaries: string[] = [];
  for (const dir of playwrightCacheDirs()) {
    if (!existsSync(dir)) continue;
    const revisions = readdirSync(dir)
      .filter((name) => /^chromium-\d+$/.test(name))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
    for (const revision of revisions) {
      binaries.push(
        join(dir, revision, 'chrome-linux64/chrome'),
        join(dir, revision, 'chrome-linux/chrome'),
        join(dir, revision, 'chrome-mac/Chromium.app/Contents/MacOS/Chromium'),
        join(dir, revision, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
        join(dir, revision, 'chrome-win/chrome.exe'),
        join(dir, revision, 'chrome-win64/chrome.exe'),
      );
    }
  }
  return binaries;
}

const systemChromiums = [
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
];

/**
 * playwright-core downloads no browser (PLAN.md 6.1). Order: an explicit path, the binary of the
 * installed playwright-core, any other cached Playwright Chromium, then a system Chrome/Chromium.
 */
export function findChromium(): string {
  const explicit = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (explicit) {
    if (!existsSync(explicit))
      throw new NoBrowserError(`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=${explicit} does not exist`);
    return explicit;
  }
  const candidates = [chromium.executablePath(), ...cachedChromiums(), ...systemChromiums];
  const found = candidates.find((candidate) => candidate && existsSync(candidate));
  if (!found) {
    throw new NoBrowserError(
      `No Chromium found. Install one with:\n\n  ${installCommand}\n\nor point PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to a Chrome/Chromium binary.`,
    );
  }
  return found;
}

export function launchChromium(): Promise<Browser> {
  return chromium.launch({ executablePath: findChromium(), headless: true });
}

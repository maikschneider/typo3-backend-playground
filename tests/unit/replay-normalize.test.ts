import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { readManifest, writeManifest } from '../../snapshot/replay/manifest.ts';
import { findSecrets, StoreNormalizer, servedRoot, servedToken } from '../../snapshot/replay/normalize.ts';

const origin = 'http://127.0.0.1:18314';
const root = '/Users/someone/repo/.cache/replay/v14';
const from = new Date('2026-11-22T10:00:00Z');
const to = new Date('2026-11-22T11:00:00Z');
const at = (date: Date, micro: string) => `${Math.floor(date.getTime() / 1000).toString(16)}${micro}`;
const during = at(new Date('2026-11-22T10:30:00Z'), '69fcb');
const before = at(new Date('2026-11-20T10:30:00Z'), '69fcb');
const hmacA = 'ad4db169b10e80d4b7629f5e849fd45f47682fc1';
const hmacB = 'cf46cce0843a496ae61aa7da11d8d2ebf6ee15a6';

const normalized = (...texts: string[]) => {
  const normalizer = new StoreNormalizer({ origin, root, from, to });
  for (const text of texts) normalizer.learn(text);
  return texts.map((text) => normalizer.apply(text));
};

describe('replay normalize: host values', () => {
  it('drops the recording origin in every encoding', () => {
    const [text] = normalized(
      `<a href="${origin}/typo3/module/web/layout">` +
        `{"url":"http:\\/\\/127.0.0.1:18314\\/typo3\\/main"}` +
        `returnUrl=http%3A%2F%2F127.0.0.1%3A18314%2Ftypo3%2F`,
    );
    assert.equal(text, '<a href="/typo3/module/web/layout">{"url":"\\/typo3\\/main"}returnUrl=%2Ftypo3%2F');
  });

  it('serves the instance directory as /var/www/html', () => {
    const [text] = normalized(`${root}/vendor/bin/typo3 and "${root.replaceAll('/', '\\/')}\\/var"`);
    assert.equal(text, `${servedRoot}/vendor/bin/typo3 and "\\/var\\/www\\/html\\/var"`);
  });

  it('keeps a token, but not its value', () => {
    const [text] = normalized(
      '?token=7082f83017e6fa4363a3c7356c55fa3b0a6a9ff4&id=1 returnUrl%3D%2Ftypo3%3Ftoken%3D7082f83017e6fa4363a3c7 ' +
        '<input name="formToken" value="c29f978c9490a1422ad1ca6039e013569ceb0b3a" />',
    );
    assert.equal(
      text,
      `?token=${servedToken}&id=1 returnUrl%3D%2Ftypo3%3Ftoken%3D${servedToken} ` +
        `<input name="formToken" value="${servedToken}" />`,
    );
  });
});

describe('replay normalize: per-value placeholders', () => {
  it('maps each HMAC to one placeholder everywhere, and two HMACs to two', () => {
    const link = `edit?P%5Bhmac%5D=${hmacA}&amp;x=1 and P[hmac]=${hmacB}`;
    const key = `GET /typo3/wizard?P%5Bhmac%5D=${hmacA}`;
    const [a, b] = normalized(link, key);
    const one = '0'.repeat(39) + '1';
    const two = '0'.repeat(39) + '2';
    assert.equal(a, `edit?P%5Bhmac%5D=${one}&amp;x=1 and P[hmac]=${two}`);
    assert.equal(b, `GET /typo3/wizard?P%5Bhmac%5D=${one}`);
  });

  it('maps uniqid() values of the walk, also with the entropy suffix and without its dot', () => {
    const [text] = normalized(`NEW${during}524512440-av NEW${during}5.24512440 id="${during}"`);
    assert.equal(text, 'NEWf000000000001524512440-av NEWf0000000000015.24512440 id="f000000000001"');
  });

  it('leaves values from before the walk and hex inside longer runs alone', () => {
    const asset = `/_assets/${during}0123456789abcdef0123/`;
    const [text] = normalized(`NEW${before} ${asset}`);
    assert.equal(text, `NEW${before} ${asset}`);
  });
});

describe('replay normalize: secret scan', () => {
  const secrets = [{ name: 'admin password', value: 'S3cret-Pass!Aa1' }];

  it('names what it found, never the value', () => {
    assert.deepEqual(findSecrets('pw S3cret-Pass!Aa1', secrets), ['admin password']);
    assert.deepEqual(findSecrets('<b>/Users/mas/Sites/x</b>', secrets), [
      'home directory: …<b>/Users/mas/Sites/x</b>…',
    ]);
    // a credential never reaches the log, not even beside its pattern's name
    assert.deepEqual(findSecrets('x $2y$12$abcdefghijklmnopqrstuv y', secrets), ['password hash']);
    assert.match(findSecrets('http://127.0.0.1:18313/typo3', secrets)[0] ?? '', /^recording port: /);
  });

  it('knows a route from a home directory', () => {
    assert.deepEqual(findSecrets('<a href="/typo3/module/users/management/BackendUser/list">', secrets), []);
  });

  it('passes a normalized document', () => {
    const [text] = normalized(`<a href="${origin}/typo3/x?token=7082f83017e6fa4363a3c7356c55fa3b0a6a9ff4">${root}</a>`);
    assert.deepEqual(findSecrets(text ?? '', secrets), []);
  });
});

describe('replay manifest', () => {
  it('detects a changed body', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tbp-manifest-'));
    mkdirSync(join(dir, 'bodies'));
    writeFileSync(join(dir, 'index.json'), '[]\n');
    writeFileSync(join(dir, 'bodies', 'a.html'), '<p>1</p>');
    const written = writeManifest(dir, {
      major: 14,
      tag: 'v14.3.11',
      commit: 'abc',
      packages: ['core'],
      steps: { total: 1, opened: 1 },
      entries: 0,
    });
    assert.equal(written.bytes, 8);
    assert.equal(readManifest(dir).contentHash, written.contentHash);
    writeFileSync(join(dir, 'bodies', 'a.html'), '<p>2</p>');
    assert.throws(() => readManifest(dir), /content changed/);
  });
});

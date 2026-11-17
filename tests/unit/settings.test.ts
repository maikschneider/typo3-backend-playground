import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { adapterFor, loadManifest, recordedSettings } from '../../src/adapters/index.ts';
import { ajaxUrlKey } from '../../src/server/module-page.ts';

describe('adapter: recorded settings', () => {
  it('uses the recorded module settings with core AJAX routes pointing to the playground', () => {
    const settings = recordedSettings(14, { acme_save: '/14/typo3/ajax/acme/save' }) as {
      ajaxUrls: Record<string, string>;
      DateConfiguration?: unknown;
    };
    assert.equal(settings.ajaxUrls.icons, '/14/typo3/ajax/_core/icons');
    assert.equal(settings.ajaxUrls.record_process, '/14/typo3/ajax/_core/record_process');
    assert.equal(settings.ajaxUrls.acme_save, '/14/typo3/ajax/acme/save');
    assert.ok(settings.DateConfiguration);
  });

  it('gives every TYPO3 version its own icon cache identifier', () => {
    const identifier = (major: 13 | 14) =>
      (adapterFor(major).settings({}) as { cache: { iconCacheIdentifier: string } }).cache.iconCacheIdentifier;
    assert.equal(identifier(13), `tbp-${loadManifest(13).typo3}`);
    assert.equal(identifier(14), `tbp-${loadManifest(14).typo3}`);
    assert.notEqual(identifier(13), identifier(14));
  });
});

describe('ajaxUrlKey', () => {
  it('drops every "ajax_" on TYPO3 13 and keeps the identifier on 14, like PageRenderer', () => {
    assert.equal(ajaxUrlKey(13, 'acme_save'), 'acme_save');
    assert.equal(ajaxUrlKey(13, 'my_ajax_tools_save'), 'my_tools_save');
    assert.equal(ajaxUrlKey(13, 'ajax_demo_save'), 'demo_save');
    assert.equal(ajaxUrlKey(14, 'my_ajax_tools_save'), 'my_ajax_tools_save');
  });
});

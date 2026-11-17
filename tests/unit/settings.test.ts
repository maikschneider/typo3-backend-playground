import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { recordedSettings } from '../../src/adapters/index.ts';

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
});

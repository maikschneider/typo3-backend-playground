import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { smoke } from '../../src/cli/smoke.ts';

describe('tbp smoke', () => {
  it('is green on TYPO3 13 and 14', async () => {
    const results = await smoke([13, 14]);
    const failed = results.flatMap((result) =>
      result.checks.filter((check) => !check.ok).map((check) => `${result.typo3} ${check.name}: ${check.detail}`),
    );
    assert.deepEqual(failed, []);
    assert.deepEqual(
      results.map((result) => result.checks.map((check) => check.name)),
      [13, 14].map(() => [
        'import-all',
        'Modal.confirm',
        'Notification.success',
        '<typo3-backend-icon>',
        'MultiStepWizard',
        'console',
        'frame',
      ]),
    );
  });
});

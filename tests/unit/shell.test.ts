import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { flashMessages, inputButton, linkButton } from '../../src/shell/components.ts';
import { iconMarkup } from '../../src/shell/icon.ts';
import { groupButtons } from '../../src/shell/types.ts';

const base = {
  title: 'New "item"',
  icon: '<icon>',
  showLabelText: false,
  classes: 't3js-new',
  dataAttributes: { action: 'new' },
  disabled: false,
};

describe('docheader buttons', () => {
  it('renders a link button like LinkButton::render()', () => {
    assert.equal(
      linkButton(13, { ...base, href: '#', role: 'button' }),
      '<a role="button" href="#" class="btn btn-sm btn-default t3js-new" title="New &quot;item&quot;" data-action="new"><icon></a>',
    );
    assert.equal(
      linkButton(14, { ...base, showLabelText: true, classes: '', dataAttributes: {}, href: '/x?a=1&b=2', role: '' }),
      '<a href="/x?a=1&amp;b=2" class="btn btn-sm btn-default " title="New &quot;item&quot;"><icon> New &quot;item&quot;</a>',
    );
  });

  it('marks a disabled link; 14 also takes it out of the tab order', () => {
    const disabled = { ...base, disabled: true, dataAttributes: {}, href: '#', role: 'button' };
    assert.match(
      linkButton(13, disabled),
      /class="btn btn-sm btn-default t3js-new disabled" title="[^"]+" aria-disabled="true">/,
    );
    assert.match(linkButton(14, disabled), /title="[^"]+" tabindex="-1" aria-disabled="true">/);
  });

  it('renders an input button like InputButton::render()', () => {
    assert.equal(
      inputButton({ ...base, disabled: true, name: '_save', value: '1', form: ' editform ' }),
      '<button name="_save" class="btn btn-sm btn-default t3js-new" value="1" title="New &quot;item&quot;" form="editform" disabled="disabled" data-action="new"><icon></button>',
    );
  });

  it('groups buttons per position, groups sorted by number', () => {
    const groups = groupButtons([
      { position: 'right', group: 90, html: 'reload' },
      { position: 'left', group: 2, html: 'b' },
      { position: 'left', group: 1, html: 'a1' },
      { position: 'left', group: 1, html: 'a2' },
      { position: 'right', group: 1, html: 'help' },
    ]);
    assert.deepEqual(groups, { left: [['a1', 'a2'], ['b']], right: [['help'], ['reload']] });
  });
});

describe('flash messages', () => {
  const icon = (identifier: string) => `<${identifier}>`;

  it('renders nothing without messages', () => {
    assert.equal(flashMessages(13, [], icon), '');
  });

  it('renders like BootstrapRenderer, escaped; 14 adds aria-live', () => {
    const messages = [
      { severity: 'error' as const, title: '', message: 'a < b' },
      { severity: 'ok' as const, title: 'Done', message: 'ok' },
    ];
    const html13 = flashMessages(13, messages, icon);
    assert.ok(html13.startsWith('<div class="typo3-messages"><div class="alert alert-danger">'));
    assert.ok(html13.includes('<actions-close>') && html13.includes('<p class="alert-message">a &lt; b</p>'));
    assert.ok(html13.includes('<div class="alert-title">Done</div>'));
    assert.equal(html13.match(/alert-title/g)?.length, 1);
    assert.ok(flashMessages(14, messages, icon).startsWith('<div class="typo3-messages" aria-live="assertive">'));
  });
});

describe('icon markup', () => {
  const icon = { sprite: '/sprite.svg#x' };
  const options = {
    identifier: 'actions-x',
    icon,
    size: 'small',
    state: 'default',
    title: null,
    bidi: false,
    overlay: null,
  };

  it('throws on a size IconSize does not know, like IconSize::from()', () => {
    assert.match(iconMarkup(options), /class="t3js-icon icon icon-size-small icon-state-default icon-actions-x"/);
    assert.throws(() => iconMarkup({ ...options, size: '"><img src=x>' }), /Unknown icon size/);
  });
});

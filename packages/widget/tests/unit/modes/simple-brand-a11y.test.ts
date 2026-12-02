import { describe, it, expect } from 'vitest';
import { createSimplePresentation } from '../../../src/modes/simple.js';
import { buildWidgetShell } from '../../../src/locale/widget-shell.js';
import { buildWidgetShellSkin } from '../../../src/skin/widget-shell-skin.js';
import { buildWidgetShellConfig } from '../../../src/configurations/widget-shell-config.js';
import type { PresentationFactoryInput } from '../../../src/modes/index.js';

// The brand home link's only text is the wordmark (the logo is aria-hidden).
// On phones the wordmark is hidden to keep the verify row on one line; it must
// stay in the accessibility tree there, or the link has no name (axe
// `link-name`, CAP-615). happy-dom does not evaluate media queries, so the phone
// rules are read from the injected stylesheet.

const EN = buildWidgetShell(null);

function mount(size: 'normal' | 'compact'): ShadowRoot {
  const shadowHost = document.createElement('div');
  document.body.appendChild(shadowHost);
  const root = shadowHost.attachShadow({ mode: 'open' });
  const input: PresentationFactoryInput = {
    host: document.createElement('div'),
    root,
    trigger: 'auto',
    width: 'auto',
    height: null,
    size,
    shell: EN,
    skin: buildWidgetShellSkin(null),
    shellConfig: buildWidgetShellConfig(null),
  };
  createSimplePresentation(input).mount();
  return root;
}

function mediaBlock(css: string, query: string): string {
  const start = css.indexOf(`@media ${query}{`);
  expect(start).toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return css.slice(start, i + 1);
  }
  throw new Error(`unterminated @media ${query}`);
}

function rulesFor(css: string, part: string): string[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => m[1]!.endsWith(`[part="${part}"]`))
    .map((m) => m[2]!);
}

describe('simple presentation brand home link name', () => {
  it.each(['normal', 'compact'] as const)('%s: the link text is the wordmark, outside any aria-hidden node', (size) => {
    const root = mount(size);
    const link = root.querySelector('[part="simple-brand-home"]')!;
    const named = [...link.querySelectorAll('*')].filter((el) => !el.closest('[aria-hidden="true"]'));
    expect(named.map((el) => el.textContent).join('').trim()).toBe(EN.strings.brandName);
  });

  it('phone rules visually hide the wordmark instead of removing it from the accessibility tree', () => {
    const root = mount('normal');
    const css = root.querySelector('style')!.textContent ?? '';
    const decls = rulesFor(mediaBlock(css, '(max-width:28rem)'), 'simple-brand-name');
    // One rule for the normal row, one for the compact (game) strip.
    expect(decls).toHaveLength(2);
    for (const d of decls) {
      expect(d).not.toMatch(/display:\s*none|visibility:\s*hidden/);
      expect(d).toContain('clip-path:inset(50%)');
      expect(d).toContain('position:absolute');
    }
  });

  it('the compact separator dot carries empty alt text so it stays out of the link name', () => {
    const css = mount('compact').querySelector('style')!.textContent ?? '';
    expect(css).toContain('[part="simple-brand-name"]::after{content:" · ";content:" · " / ""');
  });
});

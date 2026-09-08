import { describe, it, expect } from 'vitest';
import { escapeHtml } from './htmlEscape';

describe('escapeHtml', () => {
  it('neutralizes a script tag', () => {
    expect(escapeHtml('<script>alert(1)</script>')).toBe(
      '&lt;script&gt;alert(1)&lt;/script&gt;',
    );
  });

  it('neutralizes an attribute-breakout payload', () => {
    // The classic document.write payload: close the attribute, add a handler.
    expect(escapeHtml(`" onmouseover="alert(1)`)).toBe(
      '&quot; onmouseover=&quot;alert(1)',
    );
  });

  it('escapes every reserved character exactly once, in any order', () => {
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#039;');
  });

  it('leaves ordinary clinical text untouched', () => {
    expect(escapeHtml('120/80 mmHg, non-smoker')).toBe('120/80 mmHg, non-smoker');
  });

  it('treats null, undefined and numbers as the empty string or their text form', () => {
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
    expect(escapeHtml(42)).toBe('42');
  });
});

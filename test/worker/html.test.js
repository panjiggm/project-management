import { expect, it } from 'vitest';
import { cleanHtml } from '../../worker/html.js';

it.each([
  ['<p>Hi <b>there</b></p>', '<p>Hi <b>there</b></p>'],
  ['<img src=x onerror=alert(1)>', ''],
  ['<script>alert(1)</script>ok', 'ok'],
  ['<p onclick="x()">a</p>', '<p>a</p>'],
  ['<svg><a xlink:href="javascript:alert(1)">x</a></svg>', '<a rel="noopener noreferrer">x</a>'],
  ['<p style="position:fixed">a</p>', '<p>a</p>'],
])('cleans %s', (dirty, clean) => expect(cleanHtml(dirty)).toBe(clean));

it('drops javascript: links but keeps https links', () => {
  expect(cleanHtml('<a href="javascript:alert(1)">x</a>')).not.toContain('javascript:');
  expect(cleanHtml('<a href="java\nscript:alert(1)">x</a>')).not.toContain('href');
  expect(cleanHtml('<a href="https://a.test">x</a>')).toContain('href="https://a.test"');
});

it('drops protocol-relative links and forces a safe rel', () => {
  expect(cleanHtml('<a href="//evil.test">x</a>')).not.toContain('evil.test');
  expect(cleanHtml('<a href="https://a.test" rel="opener" target="_blank">x</a>')).toBe('<a href="https://a.test" rel="noopener noreferrer">x</a>');
});

it('keeps every tag the editor can produce', () => {
  const html = '<h4>a</h4><ul><li>b</li></ul><blockquote>c</blockquote><pre><code>d</code></pre><p><em>e</em><u>f</u><s>g</s></p>';
  expect(cleanHtml(html)).toBe(html);
});

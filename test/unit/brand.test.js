import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('has no trace of the old product name in the app, emails or settings', () => {
  const files = execFileSync('git', [
    'ls-files',
    '-co',
    '--exclude-standard',
    'src',
    'worker',
    'shared',
    'public',
    'index.html',
    'package.json',
    'cloudflare.config.ts',
  ])
    .toString()
    .trim()
    .split('\n');
  const old = new RegExp(['gr8', 'r'].join(''), 'i');
  expect(files.filter(f => old.test(readFileSync(f, 'utf8')))).toEqual([]);
});

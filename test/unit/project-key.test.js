import { expect, it } from 'vitest';
import { makeKey } from '../../shared/project-key.js';

it.each([
  ['Website Redesign', [], 'WR'],
  ['Marketing', [], 'MAR'],
  ['Website Redesign', ['WR'], 'WRX'],
  ['Website Redesign', ['WR', 'WRX'], 'WRXX'],
  ['株式会社', [], 'PRJ'],
])('makes a key for %s next to %j', (name, taken, key) => expect(makeKey(name, taken)).toBe(key));

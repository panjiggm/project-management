import { expect, it } from 'vitest';
import { passwordProblem } from '../../shared/password.js';

const MESSAGE = 'Use at least 10 characters, including a number or symbol';

it.each(['rahasia-123', 'aaaaaaaaa1', 'aaaaaaaaa_', 'kata sandi panjang'])('accepts %s', pw => expect(passwordProblem(pw)).toBeNull());
it.each(['', 'pendek-12', 'aaaaaaaaaaaa', 'éééééééééééé', undefined])('refuses %s', pw => expect(passwordProblem(pw)).toBe(MESSAGE));

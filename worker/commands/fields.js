import { z } from 'zod';
import { isDate } from '../../shared/dates.js';
import { LIMITS } from '../../shared/limits.js';

/* The pieces that payloads are made of. The messages are shown to people. */
export const id = z.uuid('Something is wrong with this change. Reload the page and try again.');
const atMost = n => `Use at most ${n.toLocaleString('en-US')} characters`;
export const name = what => z.string(what).trim().min(1, what).max(LIMITS.name, atMost(LIMITS.name));
export const title = z.string('Give the task a name').trim().min(1, 'Give the task a name').max(LIMITS.title, atMost(LIMITS.title));
export const longText = max => z.string().max(max, atMost(max));
export const date = z.string('Pick a date').refine(isDate, 'Pick a date');
export const oneOf = (values, message) => z.enum(values, message);
export const keysOf = object => Object.keys(object);
export const idsOf = list => list.map(x => x.id);
/* Some of these fields, at least one. */
export const patchOf = shape =>
  z
    .strictObject(shape)
    .partial()
    .refine(patch => Object.keys(patch).length > 0, 'There is nothing to change.');
export const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i, 'Choose a color');
export const workspaceName = z.string('Name your workspace').trim().min(1, 'Name your workspace').max(60, 'Use at most 60 characters');

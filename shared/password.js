/* Used by the forms and the Worker, so both give the same answer. Any character that isn't a letter counts as a symbol. */
export const passwordProblem = pw =>
  typeof pw === 'string' && pw.length >= 10 && /[^\p{L}]/u.test(pw) ? null : 'Use at least 10 characters, including a number or symbol';

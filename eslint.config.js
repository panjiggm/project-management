import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['dist/', '.wrangler/', '.cloudflare/', '.superpowers/', '.impeccable/'] },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.browser } },
  },
  {
    files: ['worker/**/*.js', 'test/worker/**/*.js'],
    languageOptions: {
      globals: { ...globals.serviceworker, FixedLengthStream: 'readonly', WebSocketPair: 'readonly', WebSocketRequestResponsePair: 'readonly' },
    },
  },
  {
    files: ['*.config.js', 'scripts/**', 'test/unit/**', 'test/e2e/**'],
    languageOptions: { globals: { ...globals.node } },
  },
];

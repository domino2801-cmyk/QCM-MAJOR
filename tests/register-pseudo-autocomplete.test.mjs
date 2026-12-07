import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('le pseudo du formulaire d’inscription utilise autocomplete username', () => {
  assert.match(html, /id="register-pseudo"[^>]*name="pseudo"[^>]*autocomplete="username"/);
});

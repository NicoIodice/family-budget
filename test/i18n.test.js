import assert from 'node:assert/strict';
import { test } from 'node:test';
import { errorText, formatNumber, monthName, setLanguage, t, translations } from '../public/js/i18n.js';

const entries = (node, prefix = '') => Object.entries(node).flatMap(([key, value]) =>
  (typeof value === 'object' ? entries(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));

test('both languages have the same texts and placeholders', () => {
  const shape = (language) => entries(translations[language])
    .map(([key, text]) => `${key} ${(text.match(/\{\w+\}/g) ?? []).sort().join()}`).sort();
  assert.deepEqual(shape('en'), shape('pt-PT'));
  assert.ok(entries(translations).every(([, text]) => text.trim()));
});

test('texts, numbers and months follow the language', () => {
  setLanguage('pt-PT');
  assert.equal(t('tabs.home'), 'Início');
  assert.match(formatNumber(1940), /^1\s940,00$/);
  assert.equal(monthName(1), 'fev');
  setLanguage('en');
  assert.equal(formatNumber(1940), '1,940.00');
  assert.equal(formatNumber(null), '–');
  assert.equal(errorText(new Error('unknown')), translations.en.errors.serverError);
  setLanguage('unknown');
  assert.equal(t('tabs.home'), 'Início');
});

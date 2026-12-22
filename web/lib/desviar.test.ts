import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ehClicavel, SELETOR_CLICAVEL } from './desviar.ts';

test('ehClicavel: só devolve true quando o elemento ou um ancestral casa com o seletor', () => {
  const visto: string[] = [];
  const botao = { closest: (s: string) => { visto.push(s); return {}; } };
  const texto = { closest: () => null };
  assert.equal(ehClicavel(botao), true);
  assert.equal(ehClicavel(texto), false);
  assert.equal(ehClicavel(null), false);
  assert.equal(ehClicavel({}), false);
  assert.equal(visto[0], SELETOR_CLICAVEL);
});

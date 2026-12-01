import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proximoIndice } from './teclado.ts';

test('↓ começa no 1º e para no último', () => {
  assert.equal(proximoIndice(-1, 3, 'ArrowDown'), 0);
  assert.equal(proximoIndice(0, 3, 'ArrowDown'), 1);
  assert.equal(proximoIndice(2, 3, 'ArrowDown'), 2);
});
test('↑ para no 1º', () => {
  assert.equal(proximoIndice(2, 3, 'ArrowUp'), 1);
  assert.equal(proximoIndice(0, 3, 'ArrowUp'), 0);
  assert.equal(proximoIndice(-1, 3, 'ArrowUp'), 0);
});
test('lista vazia não destaca nada; lista que encolheu limita o índice', () => {
  assert.equal(proximoIndice(0, 0, 'ArrowDown'), -1);
  assert.equal(proximoIndice(5, 2, 'Outra'), 1);
});

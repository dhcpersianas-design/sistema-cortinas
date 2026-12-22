import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACOES, problemaDaTecla, soTrocadas, teclaDoEvento, teclasEfetivas } from './atalhos.ts';

const ev = (o: Partial<{ altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; code: string }>) =>
  ({ altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, code: 'KeyC', ...o });

test('Alt+letra e Alt+Shift+letra viram texto; sem Alt ou com Ctrl não', () => {
  assert.equal(teclaDoEvento(ev({})), 'Alt+C');
  assert.equal(teclaDoEvento(ev({ shiftKey: true, code: 'Digit1' })), 'Alt+Shift+1');
  assert.equal(teclaDoEvento(ev({ altKey: false })), null);
  assert.equal(teclaDoEvento(ev({ ctrlKey: true })), null); // Ctrl+Alt = AltGr em alguns teclados
  assert.equal(teclaDoEvento(ev({ code: 'ArrowLeft' })), null); // Alt+← é "voltar" do navegador
});

test('padrões não repetem tecla nem usam teclas do navegador', () => {
  const t = Object.values(teclasEfetivas(null));
  assert.equal(new Set(t).size, t.length);
  for (const a of ACOES) assert.equal(problemaDaTecla(a.padrao, a.id, teclasEfetivas(null)), null, a.id);
});

test('pedidos do Gabriel: Alt+C cliente, Alt+O orçamento, Alt+A agenda, Alt+P pedidos', () => {
  const e = teclasEfetivas(null);
  assert.deepEqual([e['novo-cliente'], e['novo-orcamento'], e['agenda-medicao'], e.pedidos], ['Alt+C', 'Alt+O', 'Alt+A', 'Alt+P']);
});

test('conflito, tecla do navegador e formato inválido são recusados; limpar é permitido', () => {
  const e = teclasEfetivas(null);
  assert.match(problemaDaTecla('Alt+O', 'pedidos', e)!, /já é de/);
  assert.match(problemaDaTecla('Alt+F', 'pedidos', e)!, /navegador/);
  assert.match(problemaDaTecla('Ctrl+P', 'pedidos', e)!, /Alt/);
  assert.equal(problemaDaTecla('', 'pedidos', e), null);
  assert.equal(problemaDaTecla('Alt+P', 'pedidos', e), null); // a própria tecla
});

test('só as diferenças do padrão vão para o banco', () => {
  const e = { ...teclasEfetivas(null), pedidos: 'Alt+Shift+P', chat: '' };
  assert.deepEqual(soTrocadas(e), { pedidos: 'Alt+Shift+P', chat: '' });
  assert.deepEqual(teclasEfetivas({ chat: '' }).chat, '');
});

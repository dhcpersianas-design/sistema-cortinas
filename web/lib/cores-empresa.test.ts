import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contraste, cssDaEmpresa, paletaClara, paletaEscura } from './cores-empresa.ts';

test('DHC não sobrescreve nada', () => {
  assert.equal(cssDaEmpresa({ corModo: 'DHC', corFundo: '#f4efe6', corDestaque: '#ec5242' }), '');
});

test('branco e cinza escuro: texto, botão e escuro legíveis', () => {
  const c = paletaClara('#ffffff', '#374151');
  assert.ok(contraste(c['background']!, c['foreground']!) >= 7);
  assert.ok(contraste(c['primary']!, c['background']!) >= 4.5);
  assert.ok(contraste(c['primary']!, c['primary-foreground']!) >= 4.5);
  const e = paletaEscura('#ffffff', '#374151');
  assert.ok(contraste(e['primary']!, e['background']!) >= 4.5);
  assert.ok(contraste(e['primary']!, e['primary-foreground']!) >= 4.5);
});

test('destaque quase igual ao fundo é ajustado para dar contraste', () => {
  for (const [f, d] of [['#ffffff', '#fafafa'], ['#ffff00', '#ffee00'], ['#000000', '#111111']] as const) {
    const c = paletaClara(f, d), e = paletaEscura(f, d);
    assert.ok(contraste(c['primary']!, c['background']!) >= 4.5, `${f}/${d} claro`);
    assert.ok(contraste(e['primary']!, e['background']!) >= 4.5, `${f}/${d} escuro`);
  }
});

test('css personalizado cobre claro e escuro; cor inválida não gera css', () => {
  const css = cssDaEmpresa({ corModo: 'PERSONALIZADA', corFundo: '#ffffff', corDestaque: '#374151' });
  assert.match(css, /^:root\{.*\}\.dark\{/);
  assert.equal(cssDaEmpresa({ corModo: 'PERSONALIZADA', corFundo: 'x', corDestaque: '#374151' }), '');
});

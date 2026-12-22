import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Vistoria 22/12/2026: no passo a passo (grade de 1 coluna) o aviso de erro com "sm:col-span-2" criava uma 2ª coluna
// implícita e espremia os cartões do Novo item. O aviso só pode ocupar 2 colunas na tela única (modelo anterior).
test('aviso de erro do Novo item não abre coluna extra no passo a passo', () => {
  const fonte = readFileSync(new URL('../app/(app)/orcamentos/form-item.tsx', import.meta.url), 'utf8');
  const linha = fonte.split('\n').find((l) => l.includes('role="alert"') && l.includes('{erro}'));
  assert.ok(linha, 'linha do aviso de erro não encontrada');
  assert.ok(!/text-destructive sm:col-span-2/.test(linha), 'sm:col-span-2 fixo no aviso quebra o layout do passo a passo');
  assert.match(linha, /passos \? '' : 'sm:col-span-2'/);
});

import { describe, expect, it } from 'vitest';
import { calcularCortina, catalogoSeed, type ModeloCortinaItem } from '../src/index.js';
import type { Catalogo, Produto } from '../src/tipos.js';

/** Regra do Gabriel (28/11/2026): trilho cobrado sempre no próximo metro inteiro, barra máxima de 6 m. */
const casos: [string, string][] = [
  ['3.00', '1x3'],
  ['3.001', '1x4'],
  ['2.005', '1x3'],
  ['1.10', '1x2'],
  ['6.00', '1x6'],
  ['6.10', '1x6 + 1x1'],
  ['12.00', '2x6'],
];

/** "1x6 + 1x1" -> 7 */
const totalMetros = (txt: string) =>
  txt.split(' + ').reduce((s, p) => { const [q = 0, m = 0] = p.split('x').map(Number); return s + q * m; }, 0);

const base = { alturaPronta: '2.60', numFolhas: 2 as const, confeccao: 'WAVE' as const, tecido: { sku: 'TEC-001' } };
const barrasDe = (r: ReturnType<typeof calcularCortina>, sku: string) =>
  r.componentes.filter((c) => c.sku === sku).map((c) => c.quantidade.toNumber());

describe('trilho comum: sobe ao metro inteiro', () => {
  it.each(casos)('largura %s -> %s m', (l, esperado) => {
    const r = calcularCortina({ ...base, larguraTrilho: l, skus: { trilho: 'TRI-002' } }, catalogoSeed);
    const t = r.especificacaoTecnica['trilho'] as { barras: { tamanhoM: string; quantidade: number }[] };
    expect(t.barras.map((b) => `${b.quantidade}x${Number(b.tamanhoM)}`).join(' + ')).toBe(esperado);
    const metros = totalMetros(esperado);
    expect(barrasDe(r, 'TRI-002')).toEqual([metros]); // sem tabela por barra: 1 linha em ML com o total inteiro
  });
});

describe('trilho como acessório do modelo pronto', () => {
  const modelo = (regra: 'ML_TRILHO' | 'FIXA', quantidade?: number): ModeloCortinaItem => ({
    nome: 'Wave', acessorios: [{ sku: 'TRI-001', aplica: 'CORTINA', regra, quantidade }],
  });
  const calc = (l: string, m: ModeloCortinaItem) =>
    calcularCortina({ ...base, larguraTrilho: l, skus: { trilho: 'TRI-002' }, modelo: m }, catalogoSeed);

  it.each(casos)('"Metros do trilho" com largura %s -> %s m', (l, esperado) => {
    const metros = totalMetros(esperado);
    expect(barrasDe(calc(l, modelo('ML_TRILHO')), 'TRI-001')).toEqual([metros]);
  });

  it('"Quantidade fixa" 1 no trilho = 1 trilho inteiro na largura (1,10 -> 2 m, não 1 m)', () => {
    expect(barrasDe(calc('1.10', modelo('FIXA', 1)), 'TRI-001')).toEqual([2]);
  });

  it('"Quantidade fixa" 2 = dois trilhos (2,005 -> 2 x 3 m)', () => {
    expect(barrasDe(calc('2.005', modelo('FIXA', 2)), 'TRI-001')).toEqual([6]);
  });

  it('acessório que não é trilho continua na largura real', () => {
    const m: ModeloCortinaItem = { nome: 'X', acessorios: [{ sku: 'ACP-002', aplica: 'CORTINA', regra: 'ML_TRILHO' }] };
    expect(barrasDe(calc('1.10', m), 'ACP-002')).toEqual([1.1]);
  });

  it('deslizantes e garras usam a largura real, não a arredondada', () => {
    const m: ModeloCortinaItem = { nome: 'X', acessorios: [
      { sku: 'DES-002', aplica: 'PRIMARIO', regra: 'DESLIZANTE' }, { sku: 'FIX-002', aplica: 'CORTINA', regra: 'GARRA' }] };
    const r = calc('1.10', m);
    expect(barrasDe(r, 'DES-002')).toEqual([28]); // 110 / 4 = 27,5 -> 28 (com 2 m seriam 50)
    expect(barrasDe(r, 'FIX-002')).toEqual([4]); // CEIL(1,10 / 0,40) + 1
  });

  it('com tabela de preço por barra, cobra cada barra pelo seu preço', () => {
    const precos = Object.fromEntries([1, 2, 3, 4, 5, 6].map((t) => [String(t), { custo: t * 10, venda: t * 20 }]));
    const prod: Produto = { ...catalogoSeed.obter('TRI-001'), metadata: { vias: 1, min_ml: 1, barra_max: 6, precos_barra: precos } };
    const cat: Catalogo = { obter: (sku) => (sku === 'TRI-001' ? prod : catalogoSeed.obter(sku)) };
    const r = calcularCortina({ ...base, larguraTrilho: '6.10', skus: { trilho: 'TRI-002' }, modelo: modelo('ML_TRILHO') }, cat);
    const linhas = r.componentes.filter((c) => c.sku === 'TRI-001');
    expect(linhas.map((c) => [c.descricao, c.quantidade.toNumber(), c.unidade])).toEqual([
      [`${prod.nome} - barra 6 m`, 1, 'PC'],
      [`${prod.nome} - barra 1 m`, 1, 'PC'],
    ]);
  });
});

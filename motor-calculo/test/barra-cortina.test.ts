import { describe, expect, it } from 'vitest';
import {
  alturaMaximaNoRolo, calcularCortina, criarCatalogo, ErroEntrada, margemForro, margemTecido, PRODUTOS_SEED, sobraParaBarra,
  type EntradaCortina,
} from '../src/index.js';

/**
 * Regra do padrão x por altura (Gabriel, 28/11/2026, Ver. 0.0.2):
 * - Principal wave/prega: sobra = rolo - altura - 0,12. Barra escolhida cabe na sobra -> padrão; senão tiras.
 * - Secundário franzido: sobra = rolo - altura - 0,05; sem exigência de barra (a barra é a sobra).
 * - "Secundário segue a barra do principal": altura + 0,05 + barra do principal; não cabe -> tiras.
 * - Costuras não mudam a mão de obra.
 */
const cat = criarCatalogo([
  ...PRODUTOS_SEED,
  { sku: 'LINHO-300', nome: 'Linho Sintético', unidade: 'ML', custoUnitario: '40.00', precoVendaUnitario: '100.00', metadata: { largura_rolo: 3.0, permite_corte_horizontal: true } },
  { sku: 'SEMI-280', nome: 'Semi Blackout Gabardine 70%', unidade: 'ML', custoUnitario: '30.00', precoVendaUnitario: '80.00', metadata: { largura_rolo: 2.8, permite_corte_horizontal: true, eh_forro: true } },
  { sku: 'TEC-330', nome: 'Linho Rolo Largo', unidade: 'ML', custoUnitario: '50.00', precoVendaUnitario: '120.00', metadata: { largura_rolo: 3.3, permite_corte_horizontal: true } },
]);

// Largura 3,00 m, Wave 2,8 -> 8,40 m de tecido esticado.
const base = (h: string, extra: Partial<EntradaCortina> = {}): EntradaCortina => ({
  larguraTrilho: '3.00', alturaPronta: h, numFolhas: 2, confeccao: 'WAVE', tecido: { sku: 'LINHO-300' }, skus: { trilho: 'TRI-002' }, ...extra,
});
const qtd = (r: ReturnType<typeof calcularCortina>, sku: string) => r.componentes.find((c) => c.sku === sku)!.quantidade.toString();
const ficha = (r: ReturnType<typeof calcularCortina>, camada: 'tecido' | 'forro') => r.especificacaoTecnica[camada] as Record<string, unknown>;
const conclusao = (r: ReturnType<typeof calcularCortina>) => r.especificacaoTecnica.conclusaoCorte as string[];

describe('contas da sobra', () => {
  it('margens: principal barra + 12 cm; secundário com a barra do principal barra + 5 cm (padrão 10 cm)', () => {
    expect(margemTecido().toFixed(2)).toBe('0.22');
    expect(margemTecido('0.20').toFixed(2)).toBe('0.32');
    expect(margemTecido('0.40').toFixed(2)).toBe('0.52');
    expect(margemTecido('0.20', 'FRANZIDO').toFixed(2)).toBe('0.25');
    expect(margemForro().toFixed(2)).toBe('0.15');
    expect(margemForro('0.20').toFixed(2)).toBe('0.25');
  });
  it('exemplos do Gabriel: linho 3,00 - 2,60 - 0,12 = 0,28; semi blackout 2,80 - 2,60 - 0,05 = 0,15', () => {
    expect(sobraParaBarra('3.00', '2.60').toFixed(2)).toBe('0.28');
    expect(sobraParaBarra('2.80', '2.60', '0.05').toFixed(2)).toBe('0.15');
  });
  it('altura máxima sem tiras: rolo - barra - 12 cm', () => {
    expect(alturaMaximaNoRolo('3.00').toFixed(2)).toBe('2.78');
    expect(alturaMaximaNoRolo('3.30').toFixed(2)).toBe('3.08');
    expect(alturaMaximaNoRolo('3.00', '0.20').toFixed(2)).toBe('2.68');
    expect(alturaMaximaNoRolo('3.00', '0.28').toFixed(2)).toBe('2.60');
  });
});

describe('exemplo 1: Linho Sintético rolo 3,00, altura 2,60', () => {
  it('barra padrão do sistema 10 cm: padrão, corte 2,82, conclusão "cabe até 28 cm"', () => {
    const r = calcularCortina(base('2.60'), cat);
    expect(ficha(r, 'tecido')).toMatchObject({ modoCorte: 'HORIZONTAL', alturaCorte: '2.82', margemVertical: '0.22', barra: '0.10' });
    expect(conclusao(r)).toEqual(['Tecido principal no padrão, barra 10 cm (cabe até 28 cm).']);
  });
  it('barras de 12 a 18 cm (menu): cabem na sobra e ficam no padrão', () => {
    for (const b of ['0.12', '0.14', '0.16', '0.18']) {
      expect(ficha(calcularCortina(base('2.60', { barra: b }), cat), 'tecido').modoCorte).toBe('HORIZONTAL');
    }
  });
  it('wave rolo 3,00: vai até 2,78 no padrão; 2,79 vai por altura (Gabriel 14/12/2026)', () => {
    expect(ficha(calcularCortina(base('2.78'), cat), 'tecido')).toMatchObject({ modoCorte: 'HORIZONTAL', alturaCorte: '3.00' });
    expect(ficha(calcularCortina(base('2.79'), cat), 'tecido').modoCorte).toBe('VERTICAL_TIRAS');
  });
  it('barra 20 cm escolhida: padrão, corte 2,92, conclusão "cabe até 28 cm"', () => {
    const r = calcularCortina(base('2.60', { barra: '0.20' }), cat);
    expect(ficha(r, 'tecido')).toMatchObject({ modoCorte: 'HORIZONTAL', alturaCorte: '2.92', margemVertical: '0.32', barra: '0.20' });
    expect(qtd(r, 'LINHO-300')).toBe('8.4');
    expect(conclusao(r)).toEqual(['Tecido principal no padrão, barra 20 cm (cabe até 28 cm).']);
    expect(r.alertas.map((a) => a.codigo)).not.toContain('CORTE_EM_TIRAS');
  });
  it('barra de 28 cm ainda é padrão (corte = 3,00)', () => {
    const r = calcularCortina(base('2.60', { barra: '0.28' }), cat);
    expect(ficha(r, 'tecido')).toMatchObject({ modoCorte: 'HORIZONTAL', alturaCorte: '3.00' });
    expect(conclusao(r)[0]).toBe('Tecido principal no padrão, barra 28 cm.');
  });
  it('barra de 30 cm não cabe (sobra 28): por altura, 3 partes de 3,02 + 2 emendas x 0,05 = 9,16 -> 9,20', () => {
    const r = calcularCortina(base('2.60', { barra: '0.30' }), cat);
    expect(ficha(r, 'tecido')).toMatchObject({ modoCorte: 'VERTICAL_TIRAS', alturaCorte: '3.02', numTiras: 3, emendas: 2 });
    expect(qtd(r, 'LINHO-300')).toBe('9.2');
    const a = r.alertas.find((x) => x.codigo === 'CORTE_EM_TIRAS')!;
    expect(a.severidade).toBe('ATENCAO');
    expect(a.mensagem).toContain('sobra de 0.28 m para a barra, menor que a barra de 30 cm');
    expect(conclusao(r)[0]).toBe('Tecido principal por altura (corte em tiras): 3 parte(s) de 3.02 m, barra 30 cm.');
  });
});

describe('exemplo 2: secundário Semi Blackout rolo 2,80, altura 2,60', () => {
  const comSemi = (extra: Partial<EntradaCortina> = {}) => base('2.60', { forro: { sku: 'SEMI-280', fator: '1.8' }, ...extra });
  it('sem a opção: padrão com barra de 15 cm (sobra, acima do mínimo de 10), sem aviso', () => {
    const r = calcularCortina(comSemi(), cat);
    expect(ficha(r, 'forro')).toMatchObject({ modoCorte: 'HORIZONTAL', alturaCorte: '2.80', barra: '0.15' });
    // Fator 1,8 (explícito): 3,00 x 1,8 = 5,40 m
    expect(qtd(r, 'SEMI-280')).toBe('5.4');
    expect(conclusao(r)[1]).toBe('Tecido secundário no padrão, barra 15 cm (sobra do rolo).');
    expect(r.alertas.map((a) => a.codigo)).not.toContain('CORTE_EM_TIRAS');
  });
  it('com a opção "segue a barra do principal" (20 cm): por altura, 2 partes de 2,85 + 1 emenda = 5,75 -> 5,80', () => {
    const r = calcularCortina(comSemi({ barra: '0.20', secundarioMesmaBarra: true }), cat);
    // 5,40 / 2,80 -> 2 tiras de 2,60 + 0,05 + 0,20 = 2,85
    expect(ficha(r, 'forro')).toMatchObject({ modoCorte: 'VERTICAL_TIRAS', alturaCorte: '2.85', numTiras: 2, emendas: 1, barra: '0.20' });
    expect(qtd(r, 'SEMI-280')).toBe('5.8');
    expect(conclusao(r)[1]).toBe('Tecido secundário por altura (corte em tiras): 2 parte(s) de 2.85 m, barra 20 cm, mesma barra do principal.');
    // Marcado pelo vendedor: não é anormalidade, sem aviso.
    expect(r.alertas.map((a) => a.codigo)).not.toContain('CORTE_EM_TIRAS');
    expect(r.especificacaoTecnica.secundarioMesmaBarra).toBe(true);
  });
  it('com a opção e o rolo comportando a barra, segue no padrão (forro rolo 3,00: 2,85 <= 3,00)', () => {
    const r = calcularCortina(base('2.60', { barra: '0.20', forro: { sku: 'TEC-002' }, secundarioMesmaBarra: true }), cat);
    expect(ficha(r, 'forro')).toMatchObject({ modoCorte: 'HORIZONTAL', alturaCorte: '2.85', barra: '0.20' });
    expect(conclusao(r)[1]).toBe('Tecido secundário no padrão, barra 20 cm, mesma do principal.');
  });
  it('sem a opção e sem sobra (altura 2,80 no rolo 2,80): por altura com aviso', () => {
    const r = calcularCortina(base('2.80', { tecido: { sku: 'TEC-330' }, forro: { sku: 'SEMI-280' } }), cat);
    expect(ficha(r, 'forro')).toMatchObject({ modoCorte: 'VERTICAL_TIRAS', alturaCorte: '2.95' });
    expect(r.alertas.find((a) => a.codigo === 'CORTE_EM_TIRAS')!.mensagem).toContain('Tecido secundário');
  });
  it('sobra abaixo de 10 cm vai por altura (altura 2,75 no rolo 2,80 = sobra 0)', () => {
    const r = calcularCortina(base('2.75', { tecido: { sku: 'TEC-330' }, forro: { sku: 'SEMI-280' } }), cat);
    expect(ficha(r, 'forro')).toMatchObject({ modoCorte: 'VERTICAL_TIRAS', alturaCorte: '2.90' });
  });
  it('sobra de exatamente 10 cm é padrão (altura 2,65 no rolo 2,80)', () => {
    const r = calcularCortina(base('2.65', { tecido: { sku: 'TEC-330' }, forro: { sku: 'SEMI-280' } }), cat);
    expect(ficha(r, 'forro')).toMatchObject({ modoCorte: 'HORIZONTAL', alturaCorte: '2.80', barra: '0.10' });
  });
  it('forro franzido rolo 3,00: vai até 2,85 (3,00 - 0,05 - 0,10); 2,86 vai por altura', () => {
    const f = (h: string) => ficha(calcularCortina(base(h, { forro: { sku: 'TEC-002' } }), cat), 'forro');
    expect(f('2.85')).toMatchObject({ modoCorte: 'HORIZONTAL', barra: '0.10' });
    expect(f('2.86').modoCorte).toBe('VERTICAL_TIRAS');
  });
});

describe('costuras não mudam a mão de obra', () => {
  it('padrão e por altura pagam a mesma confecção (largura x fator)', () => {
    const padrao = calcularCortina(base('2.60', { barra: '0.20', forro: { sku: 'SEMI-280', fator: '1.8' } }), cat);
    const tiras = calcularCortina(base('2.60', { barra: '0.30', forro: { sku: 'SEMI-280', fator: '1.8' }, secundarioMesmaBarra: true }), cat);
    expect(qtd(tiras, 'LINHO-300')).not.toBe(qtd(padrao, 'LINHO-300'));
    expect(qtd(tiras, 'MDO-001')).toBe(qtd(padrao, 'MDO-001'));
    expect(qtd(tiras, 'MDO-002')).toBe(qtd(padrao, 'MDO-002'));
    expect(qtd(tiras, 'MDO-001')).toBe('8.4');
    expect(qtd(tiras, 'MDO-002')).toBe('5.4');
  });
});

describe('bordas', () => {
  it.each([
    ['0.20', '2.68'], ['0.30', '2.58'], ['0.40', '2.48'], ['0.50', '2.38'], ['0.60', '2.28'], ['0.70', '2.18'],
  ])('barra %s: rolo 3,00 atende exatamente até %s m', (barra, hMax) => {
    expect(ficha(calcularCortina(base(hMax, { barra }), cat), 'tecido').modoCorte).toBe('HORIZONTAL');
    const acima = (Number(hMax) + 0.01).toFixed(2);
    expect(ficha(calcularCortina(base(acima, { barra }), cat), 'tecido').modoCorte).toBe('VERTICAL_TIRAS');
  });
  it('rolo 3,30 com barra 10 cm: até 3,08 m', () => {
    expect(ficha(calcularCortina(base('3.08', { tecido: { sku: 'TEC-330' } }), cat), 'tecido').modoCorte).toBe('HORIZONTAL');
    expect(ficha(calcularCortina(base('3.09', { tecido: { sku: 'TEC-330' } }), cat), 'tecido').modoCorte).toBe('VERTICAL_TIRAS');
  });
  it('principal franzido usa 5 cm de acabamento: rolo 3,00 com barra 10 até 2,85', () => {
    expect(ficha(calcularCortina(base('2.85', { confeccao: 'FRANZIDO' }), cat), 'tecido')).toMatchObject({ modoCorte: 'HORIZONTAL', alturaCorte: '3.00' });
    expect(ficha(calcularCortina(base('2.86', { confeccao: 'FRANZIDO' }), cat), 'tecido').modoCorte).toBe('VERTICAL_TIRAS');
  });
  it('1 tira não tem emenda: trilho 1,00, fator 2,8 = 2,80 < rolo 3,00 -> 1 x 3,03 = 3,10', () => {
    const r = calcularCortina(base('2.71', { larguraTrilho: '1.00', barra: '0.20' }), cat);
    expect(ficha(r, 'tecido')).toMatchObject({ numTiras: 1, emendas: 0 });
    expect(qtd(r, 'LINHO-300')).toBe('3.1');
  });
  it('sem barra informada é igual a barra de 10 cm', () => {
    expect(qtd(calcularCortina(base('2.50'), cat), 'LINHO-300')).toBe(qtd(calcularCortina(base('2.50', { barra: '0.10' }), cat), 'LINHO-300'));
  });
  it('barra acima de 1,00 m é erro de digitação', () => {
    expect(() => calcularCortina(base('2.50', { barra: '20' }), cat)).toThrow(ErroEntrada);
  });
  it('margemBarra informada à mão continua valendo (orçamentos antigos)', () => {
    const r = calcularCortina(base('2.60', { barra: '0.70', tecido: { sku: 'LINHO-300', margemBarra: '0.30' } }), cat);
    expect(ficha(r, 'tecido').alturaCorte).toBe('2.90');
  });
});

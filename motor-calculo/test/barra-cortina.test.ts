import { describe, expect, it } from 'vitest';
import {
  alturaMaximaNoRolo, calcularCortina, criarCatalogo, ErroEntrada, margemForro, margemTecido, PRODUTOS_SEED,
  type EntradaCortina,
} from '../src/index.js';

/**
 * Tamanho da barra (Gabriel, 28/11/2026): altura de corte = altura pronta + barra + 10 cm.
 * Rolo 3,00 m com barra 20 cm atende até 2,70 m; rolo 3,30 m até 3,00 m; acima, corte em tiras.
 * Forro / tecido secundário: obrigatoriamente a mesma altura de corte do tecido principal.
 */
const cat = criarCatalogo([
  ...PRODUTOS_SEED,
  { sku: 'TEC-330', nome: 'Linho Rolo Largo', unidade: 'ML', custoUnitario: '50.00', precoVendaUnitario: '120.00', metadata: { largura_rolo: 3.3, permite_corte_horizontal: true } },
  { sku: 'FOR-300', nome: 'Forro Rolo 3,00', unidade: 'ML', custoUnitario: '20.00', precoVendaUnitario: '50.00', metadata: { largura_rolo: 3.0, permite_corte_horizontal: true, eh_forro: true } },
]);

// Largura 3,00 m, Wave 2,8 -> 8,40 m de tecido esticado.
const base = (h: string, extra: Partial<EntradaCortina> = {}): EntradaCortina => ({
  larguraTrilho: '3.00', alturaPronta: h, numFolhas: 2, confeccao: 'WAVE', tecido: { sku: 'TEC-001' }, skus: { trilho: 'TRI-002' }, ...extra,
});
const tecido = (r: ReturnType<typeof calcularCortina>, sku = 'TEC-001') => r.componentes.find((c) => c.sku === sku)!;
const ficha = (r: ReturnType<typeof calcularCortina>, camada: 'tecido' | 'forro') => r.especificacaoTecnica[camada] as Record<string, unknown>;

describe('margens da barra', () => {
  it('tecido = barra + 10 cm; forro igual ao tecido', () => {
    expect(margemTecido().toString()).toBe('0.3');
    expect(margemTecido('0.40').toString()).toBe('0.5');
    expect(margemForro().toString()).toBe('0.3');
    expect(margemForro('0.70').toString()).toBe('0.8');
  });
  it('altura máxima sem tiras: rolo - barra - 10 cm', () => {
    expect(alturaMaximaNoRolo('3.00').toFixed(2)).toBe('2.70');
    expect(alturaMaximaNoRolo('3.30').toFixed(2)).toBe('3.00');
    expect(alturaMaximaNoRolo('3.00', '0.40').toFixed(2)).toBe('2.50');
    expect(alturaMaximaNoRolo('3.30', '0.70').toFixed(2)).toBe('2.50');
  });
});

describe('rolo 3,00 m com barra 20 cm (padrão)', () => {
  it('2,70 m cabe no rolo: 2,70 + 0,20 + 0,10 = 3,00 (tecido deitado)', () => {
    const r = calcularCortina(base('2.70'), cat);
    expect(ficha(r, 'tecido')).toMatchObject({ modoCorte: 'HORIZONTAL', alturaCorte: '3.00', margemVertical: '0.30' });
    expect(tecido(r).quantidade.toString()).toBe('8.4');
    expect(r.especificacaoTecnica.barra).toBe('0.20');
    expect(r.alertas.map((a) => a.codigo)).not.toContain('CORTE_EM_TIRAS');
  });
  it('2,71 m passa do rolo: tiras (3 x 3,01 = 9,03 + 2 emendas x 0,05 = 9,13 -> 9,20 m) com aviso', () => {
    const r = calcularCortina(base('2.71'), cat);
    expect(ficha(r, 'tecido')).toMatchObject({ modoCorte: 'VERTICAL_TIRAS', alturaCorte: '3.01', numTiras: 3 });
    expect(tecido(r).quantidade.toString()).toBe('9.2');
    expect(ficha(r, 'tecido').emendas).toBe(2);
    const a = r.alertas.find((x) => x.codigo === 'CORTE_EM_TIRAS')!;
    expect(a.severidade).toBe('ATENCAO');
    expect(a.mensagem).toContain('atende até 2.70 m com barra de 20 cm');
  });
  it('sem barra informada é igual a barra de 20 cm', () => {
    const r1 = calcularCortina(base('2.50'), cat);
    const r2 = calcularCortina(base('2.50', { barra: '0.20' }), cat);
    expect(tecido(r1).quantidade.toString()).toBe(tecido(r2).quantidade.toString());
  });
});

describe('barras maiores', () => {
  it('barra 40 cm: rolo 3,00 atende até 2,50', () => {
    const ok = calcularCortina(base('2.50', { barra: '0.40' }), cat);
    expect(ficha(ok, 'tecido')).toMatchObject({ modoCorte: 'HORIZONTAL', alturaCorte: '3.00', margemVertical: '0.50' });
    const tiras = calcularCortina(base('2.60', { barra: '0.40' }), cat);
    // 2,60 + 0,40 + 0,10 = 3,10 -> 3 tiras x 3,10 = 9,30 + 2 emendas x 0,05 = 9,40 m
    expect(ficha(tiras, 'tecido')).toMatchObject({ modoCorte: 'VERTICAL_TIRAS', alturaCorte: '3.10', numTiras: 3 });
    expect(tecido(tiras).quantidade.toString()).toBe('9.4');
  });
  it.each([
    ['0.30', '2.60'], ['0.40', '2.50'], ['0.50', '2.40'], ['0.60', '2.30'], ['0.70', '2.20'],
  ])('barra %s: rolo 3,00 atende exatamente até %s m', (barra, hMax) => {
    expect(ficha(calcularCortina(base(hMax, { barra }), cat), 'tecido').modoCorte).toBe('HORIZONTAL');
    const acima = (Number(hMax) + 0.01).toFixed(2);
    expect(ficha(calcularCortina(base(acima, { barra }), cat), 'tecido').modoCorte).toBe('VERTICAL_TIRAS');
  });
  it('barra acima de 1,00 m é erro de digitação', () => {
    expect(() => calcularCortina(base('2.50', { barra: '20' }), cat)).toThrow(ErroEntrada);
  });
});

describe('rolo 3,30 m', () => {
  const largo = (h: string, extra: Partial<EntradaCortina> = {}) => base(h, { tecido: { sku: 'TEC-330' }, ...extra });
  it('barra 20 cm: até 3,00 m deitado (3,00 + 0,20 + 0,10 = 3,30)', () => {
    const r = calcularCortina(largo('3.00'), cat);
    expect(ficha(r, 'tecido')).toMatchObject({ modoCorte: 'HORIZONTAL', alturaCorte: '3.30' });
    expect(tecido(r, 'TEC-330').quantidade.toString()).toBe('8.4');
  });
  it('3,01 m vai em tiras: 3 x 3,31 = 9,93 + 0,10 de emendas = 10,03 -> 10,10 m', () => {
    const r = calcularCortina(largo('3.01'), cat);
    expect(ficha(r, 'tecido')).toMatchObject({ modoCorte: 'VERTICAL_TIRAS', alturaCorte: '3.31', numTiras: 3 });
    expect(tecido(r, 'TEC-330').quantidade.toString()).toBe('10.1');
  });
  it('2,71 m que não cabe no rolo 3,00 cabe no 3,30', () => {
    expect(ficha(calcularCortina(largo('2.71'), cat), 'tecido').modoCorte).toBe('HORIZONTAL');
  });
  it('barra 40 cm: até 2,80 m', () => {
    expect(ficha(calcularCortina(largo('2.80', { barra: '0.40' }), cat), 'tecido').modoCorte).toBe('HORIZONTAL');
    expect(ficha(calcularCortina(largo('2.81', { barra: '0.40' }), cat), 'tecido').modoCorte).toBe('VERTICAL_TIRAS');
  });
});

describe('forro na mesma altura do tecido principal (obrigatório)', () => {
  const comForro = (h: string, barra?: string) => base(h, { forro: { sku: 'FOR-300' }, ...(barra ? { barra } : {}) });
  it('barra 20 cm: cortina 2,60 -> tecido e forro cortam 2,90', () => {
    const r = calcularCortina(comForro('2.60'), cat);
    expect(ficha(r, 'tecido').alturaCorte).toBe('2.90');
    expect(ficha(r, 'forro')).toMatchObject({ alturaCorte: '2.90', margemVertical: '0.30', modoCorte: 'HORIZONTAL' });
  });
  it('barra 40 cm: cortina 2,50 -> tecido e forro cortam 3,00 (cabem no rolo 3,00)', () => {
    const r = calcularCortina(comForro('2.50', '0.40'), cat);
    expect(ficha(r, 'tecido').alturaCorte).toBe('3.00');
    expect(ficha(r, 'forro')).toMatchObject({ alturaCorte: '3.00', margemVertical: '0.50', modoCorte: 'HORIZONTAL' });
    // Forro 1,8: 3,00 x 1,8 = 5,40 m
    expect(tecido(r, 'FOR-300').quantidade.toString()).toBe('5.4');
  });
  it('forro limite 2,70 no rolo 3,00; 2,71 vai em tiras junto com o tecido', () => {
    expect(ficha(calcularCortina(comForro('2.70'), cat), 'forro').modoCorte).toBe('HORIZONTAL');
    const r = calcularCortina(comForro('2.71'), cat);
    // 5,40 / 3,00 -> 2 tiras x 3,01 = 6,02 + 1 emenda x 0,05 = 6,07 -> 6,10 m
    expect(ficha(r, 'forro')).toMatchObject({ modoCorte: 'VERTICAL_TIRAS', alturaCorte: '3.01', numTiras: 2 });
    expect(tecido(r, 'FOR-300').quantidade.toString()).toBe('6.1');
    expect(r.alertas.filter((a) => a.codigo === 'CORTE_EM_TIRAS')).toHaveLength(2);
  });
  it('forro com rolo mais estreito que o tecido vai em tiras na mesma altura', () => {
    // TEC-003 (rolo 2,80) com cortina 2,60: 2,60 + 0,20 + 0,10 = 2,90 > 2,80
    const r = calcularCortina(base('2.60', { forro: { sku: 'TEC-003' } }), cat);
    expect(ficha(r, 'forro')).toMatchObject({ modoCorte: 'VERTICAL_TIRAS', alturaCorte: '2.90' });
  });
});

describe('emendas no corte em tiras (+5 cm cada)', () => {
  it('tecido deitado não tem emenda', () => {
    const r = calcularCortina(base('2.70'), cat);
    expect(ficha(r, 'tecido').emendas).toBeUndefined();
    expect(tecido(r).quantidade.toString()).toBe('8.4');
  });
  it('1 tira não tem emenda: trilho 1,00, fator 2,8 = 2,80 < rolo 3,00 -> 1 x 3,01 = 3,10', () => {
    const r = calcularCortina(base('2.71', { larguraTrilho: '1.00' }), cat);
    expect(ficha(r, 'tecido')).toMatchObject({ numTiras: 1, emendas: 0 });
    expect(tecido(r).quantidade.toString()).toBe('3.1');
  });
});

describe('compatibilidade', () => {
  it('margemBarra informada à mão continua valendo (orçamentos antigos)', () => {
    const r = calcularCortina(base('2.60', { barra: '0.70', tecido: { sku: 'TEC-001', margemBarra: '0.30' } }), cat);
    expect(ficha(r, 'tecido').alturaCorte).toBe('2.90');
  });
});

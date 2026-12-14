import { describe, expect, it } from 'vitest';
import { calcularItem, criarCatalogo, PRODUTOS_SEED, type Produto } from '../src/index.js';

/**
 * Exemplo do Gabriel (01/12/2026): cortina 3,50 m x 6,20 m (pé-direito alto), Wave + forro.
 * Primário Linho Sintético 113gr e secundário Forro Microfibra 90gr, rolos de 3,00 m. Com altura
 * maior que o rolo, o tecido é cortado em tiras na altura (com emendas); tecido mais estreito recalcula.
 */
const tecido = (sku: string, rolo: number, forro: boolean, venda: number): Produto => ({
  sku, nome: sku, unidade: 'ML', custoUnitario: String(venda / 2), precoVendaUnitario: String(venda),
  metadata: { largura_rolo: rolo, eh_forro: forro, permite_corte_horizontal: true },
});
const cat = criarCatalogo([
  ...PRODUTOS_SEED,
  tecido('LIN-300', 3.0, false, 39.8), tecido('LIN-280', 2.8, false, 39.8), tecido('LIN-200', 2.0, false, 39.8),
  tecido('FOR-300', 3.0, true, 25.2), tecido('FOR-280', 2.8, true, 25.2),
]);
const calc = (prim: string, sec: string) => calcularItem({ tipo: 'CORTINA', entrada: {
  larguraTrilho: '3.50', alturaPronta: '6.20', numFolhas: 2, confeccao: 'WAVE', tecido: { sku: prim }, forro: { sku: sec, fator: '1.8' },
} }, [], cat);
const ml = (r: ReturnType<typeof calc>, sku: string) => r.componentes.find((c) => c.sku === sku)!.quantidade.toString();

describe('cortina 3,50 x 6,20 (pé-direito alto)', () => {
  it('rolo de 3,00 m: tiras na altura com emendas', () => {
    const r = calc('LIN-300', 'FOR-300');
    expect(ml(r, 'LIN-300')).toBe('26.3');
    expect(ml(r, 'FOR-300')).toBe('19.5');
  });
  it('tecido mais estreito recalcula', () => {
    const r8 = calc('LIN-280', 'FOR-280');
    const r2 = calc('LIN-200', 'FOR-300');
    // Rolo 2,80: 9,80 / 2,80 = 3,5 -> 4 tiras (igual ao de 3,00). Rolo 2,00: 5 tiras x 6,52 + 4 emendas = 32,8 ML.
    expect([ml(r8, 'LIN-280'), ml(r8, 'FOR-280')]).toEqual(['26.3', '19.5']);
    expect(ml(r2, 'LIN-200')).toBe('32.8');
  });
});

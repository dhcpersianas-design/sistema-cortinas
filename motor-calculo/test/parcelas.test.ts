import { describe, expect, it } from 'vitest';
import { opcoesParcelas, type RegraCartao } from '../src/index.js';

const regra: RegraCartao = { semJuros: 3, repassa: true, taxas: { '2': '4', '3': '5', '4': '6', '12': '15' } };

describe('opcoesParcelas (Gabriel, 28/11/2026)', () => {
  it('até 3x sem juros pelo valor cheio; acima embute a taxa (para cima)', () => {
    const o = opcoesParcelas('1000', regra);
    expect(o.map((x) => x.parcelas)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(o[0]).toEqual({ parcelas: 2, semJuros: true, total: '1000.00', valorParcela: '500.00' });
    expect(o[1]).toEqual({ parcelas: 3, semJuros: true, total: '1000.00', valorParcela: '333.34' });
    expect(o[2]).toEqual({ parcelas: 4, semJuros: false, total: '1063.83', valorParcela: '265.96' });
    expect(o[10]).toEqual({ parcelas: 12, semJuros: false, total: '1176.48', valorParcela: '98.04' });
  });
  it('repasse desligado: tudo sem juros; valor zero: sem opções', () => {
    expect(opcoesParcelas('600', { ...regra, repassa: false }).every((x) => x.semJuros && x.total === '600.00')).toBe(true);
    expect(opcoesParcelas('0', regra)).toEqual([]);
  });
});

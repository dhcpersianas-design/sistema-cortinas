import { describe, expect, it } from 'vitest';
import {
  descontoPixAutomatico, descontoPixEfetivo, opcoesParcelas, totalizarOrcamento, valorComRepasse, type RegraCartao,
} from '../src/index.js';

const regra: RegraCartao = { semJuros: 3, repassa: true, taxas: { '2': '4', '3': '5', '4': '6', '12': '15' } };
// Tabela Visa/Master da InfinitePay (Gabriel, 01/12/2026).
const visaMaster: RegraCartao = {
  semJuros: 3, repassa: true,
  taxas: { '1': '3.15', '2': '5.39', '3': '6.12', '4': '6.85', '5': '7.57', '6': '8.28', '7': '8.99', '8': '9.69', '9': '10.38', '10': '11.06', '11': '11.74', '12': '12.40' },
};

describe('opcoesParcelas (Gabriel, 28/11/2026 e 01/12/2026)', () => {
  it('até 3x sem juros pelo valor cheio; acima embute a taxa (centavo mais próximo)', () => {
    const o = opcoesParcelas('1000', regra);
    expect(o.map((x) => x.parcelas)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(o[0]).toEqual({ parcelas: 2, semJuros: true, total: '1000.00', valorParcela: '500.00' });
    expect(o[1]).toEqual({ parcelas: 3, semJuros: true, total: '1000.00', valorParcela: '333.34' });
    expect(o[2]).toEqual({ parcelas: 4, semJuros: false, total: '1063.83', valorParcela: '265.96' });
    expect(o[10]).toEqual({ parcelas: 12, semJuros: false, total: '1176.47', valorParcela: '98.04' });
  });
  it('exemplo do simulador: R$ 1.000 em 12x com 12,40% = R$ 1.141,55 (12x de R$ 95,13)', () => {
    expect(valorComRepasse('1000', '12.40').toFixed(2)).toBe('1141.55');
    const o12 = opcoesParcelas('1000', visaMaster).find((x) => x.parcelas === 12)!;
    expect(o12).toEqual({ parcelas: 12, semJuros: false, total: '1141.55', valorParcela: '95.13' });
  });
  it('a loja recebe o valor cheio (diferença de no máximo meio centavo antes da maquininha arredondar)', () => {
    for (const valor of ['840.86', '1000', '2499.99', '17.03', '12345.67']) {
      for (const [n, taxa] of Object.entries(visaMaster.taxas)) {
        if (Number(n) <= 3) continue;
        const cobrado = valorComRepasse(valor, taxa);
        const recebe = cobrado.mul(1 - Number(taxa) / 100);
        expect(Math.abs(recebe.toNumber() - Number(valor))).toBeLessThanOrEqual(0.005);
        // parcela para cima: as parcelas somadas nunca ficam abaixo do total
        const o = opcoesParcelas(valor, visaMaster).find((x) => x.parcelas === Number(n))!;
        expect(Number(o.valorParcela) * Number(n)).toBeGreaterThanOrEqual(Number(o.total) - 1e-9);
      }
    }
  });
  it('repasse desligado: tudo sem juros; valor zero: sem opções', () => {
    expect(opcoesParcelas('600', { ...regra, repassa: false }).every((x) => x.semJuros && x.total === '600.00')).toBe(true);
    expect(opcoesParcelas('0', regra)).toEqual([]);
  });
});

describe('desconto automático do PIX (Gabriel, 01/12/2026)', () => {
  const itens = [{ vendaTotal: '1000', custoTotal: '400' }, { vendaTotal: '681.72', custoTotal: '300' }];
  const p = { taxaPagamentoPct: '0', aliquotaImpostoPct: '0', comissaoPct: '0' };
  it('é o máximo que mantém a margem saudável (45%) e nunca derruba a margem', () => {
    const desc = descontoPixAutomatico(itens, '0', p, '45');
    expect(desc.gt(0)).toBe(true);
    const t = totalizarOrcamento(itens, { descontoTipo: 'VALOR', descontoValor: desc.toFixed(2) }, p);
    expect(t.margemLiquidaPct.gte(45)).toBe(true);
    expect(t.semaforo).toBe('VERDE');
    // R$ 1 a mais já derruba a margem: é o máximo (a margem é arredondada a 2 casas).
    const t2 = totalizarOrcamento(itens, { descontoTipo: 'VALOR', descontoValor: desc.plus('1').toFixed(2) }, p);
    expect(t2.margemLiquidaPct.lt(45)).toBe(true);
  });
  it('com comissão e imposto também não derruba a margem', () => {
    const p2 = { taxaPagamentoPct: '0', aliquotaImpostoPct: '6', comissaoPct: '5' };
    const desc = descontoPixAutomatico(itens, '50', p2, '45');
    const t = totalizarOrcamento(itens, { descontoTipo: 'VALOR', descontoValor: desc.toFixed(2), acrescimo: '50' }, p2);
    expect(t.margemLiquidaPct.gte(45)).toBe(true);
  });
  it('respeita o limite de desconto do vendedor', () => {
    expect(descontoPixAutomatico(itens, '0', p, '45', '5').toFixed(2)).toBe('84.08');
  });
  it('margem já abaixo do saudável: sem desconto', () => {
    expect(descontoPixAutomatico([{ vendaTotal: '100', custoTotal: '80' }], '0', p, '45').toFixed(2)).toBe('0.00');
  });
  it('vale o maior entre o automático e o digitado', () => {
    expect(descontoPixEfetivo('120.50', '0').toFixed(2)).toBe('120.50');
    expect(descontoPixEfetivo('120.50', '200').toFixed(2)).toBe('200.00');
  });
});

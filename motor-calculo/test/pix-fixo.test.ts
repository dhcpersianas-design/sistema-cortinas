import { describe, expect, it } from 'vitest';
import { baseDescontoPix, checarLiberacao, d, descontoPixFixo, ehSkuInstalacao, MARKUP_PADRAO_PCT, precoVendaSugerido } from '../src/index.js';

describe('tabela comercial nova (04/12/2026)', () => {
  it('markup padrão 110%: venda = 2,10x o custo', () => {
    expect(MARKUP_PADRAO_PCT).toBe('110');
    expect(precoVendaSugerido('100').toFixed(2)).toBe('210.00');
  });
  it('instalação (INS-) fica fora da base do desconto do PIX', () => {
    expect(ehSkuInstalacao('INS-010')).toBe(true);
    expect(ehSkuInstalacao('TEC-001')).toBe(false);
    const base = baseDescontoPix([{ vendaTotal: '1300', componentes: [{ sku: 'TEC-001', precoTotal: '1000' }, { sku: 'INS-011', precoTotal: '300' }] }]);
    expect(base.toFixed(2)).toBe('1000.00');
  });
  it('PIX: 5% padrão, teto 7% sem senha, acima só com a senha do adm, nunca abaixo de 5%', () => {
    const f = (dig: string) => descontoPixFixo('1000', dig).efetivo.toFixed(2);
    expect(f('0')).toBe('50.00');
    expect(f('70')).toBe('70.00');
    expect(f('80')).toBe('80.00'); // acima do teto vale, mas exige liberação
    expect(f('2000')).toBe('1000.00');
    expect(f('20')).toBe('50.00');
    expect(descontoPixFixo('1000', '80').pctBase.toFixed(2)).toBe('8.00');
    const t = { semaforo: 'VERDE' as const, descontoPct: d('0'), margemLiquidaPct: d('50') };
    expect(checarLiberacao(t, null, { pctBase: '7.00', tetoPct: '7' }).exige).toBe(false);
    expect(checarLiberacao(t, null, { pctBase: '7.01', tetoPct: '7' }).exige).toBe(true);
  });
});

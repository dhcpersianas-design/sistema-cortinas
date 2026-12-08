import { describe, expect, it } from 'vitest';
import { aplicarRegraInstalacao, comExcecaoInstalacao, excecaoInstalacao, precificarInstalacoes } from '../src/instalacao.js';
import { calcularItem } from '../src/configurador.js';
import { calcularPersiana } from '../src/persiana.js';
import { PRODUTOS_SEED, catalogoSeed, criarCatalogo } from '../src/catalogo-seed.js';

const entrada = { sku: 'PER-001', medida: { tipo: 'PRODUCAO' as const, largura: '1.40', altura: '1.50' }, acionamento: 'MANUAL' as const, ladoComando: 'DIREITO' as const, sentidoEnrolamento: 'NORMAL' as const, possuiBando: false };

describe('regras de instalação', () => {
  it('regra da linha troca o serviço; exceção do produto vence', () => {
    const extra = { sku: 'SRV-010', nome: 'Inst Rolo', unidade: 'PC' as const, custoUnitario: '40', precoVendaUnitario: '99' };
    const comRegra = PRODUTOS_SEED.map((p) => aplicarRegraInstalacao(p, p.sku === 'PER-001' ? { manual: 'SRV-010', motorizada: 'SRV-003' } : null));
    const r = calcularPersiana(entrada, criarCatalogo([...comRegra, extra]));
    expect(r.componentes.filter((c) => c.sku.startsWith('SRV-')).map((c) => c.sku)).toEqual(['SRV-010']);

    const proprio = { ...PRODUTOS_SEED.find((p) => p.sku === 'PER-001')!, metadata: { skus: { instalacaoManual: 'SRV-003', bando: 'ACP-001' } } };
    expect(excecaoInstalacao(aplicarRegraInstalacao(proprio, { manual: 'SRV-010' }).metadata)).toEqual({ manual: 'SRV-003', motorizada: null });
  });

  it('gravar/tirar exceção não mexe nos outros códigos', () => {
    const m = comExcecaoInstalacao({ a: 1, skus: { bando: 'X' } }, { manual: 'SRV-010' });
    expect(m).toEqual({ a: 1, skus: { bando: 'X', instalacaoManual: 'SRV-010' } });
    expect(comExcecaoInstalacao(m, {})).toEqual({ a: 1, skus: { bando: 'X' } });
    expect(comExcecaoInstalacao({ skus: { instalacaoManual: 'Y' } }, {})).toEqual({});
  });
});

const ANT = { tabelaAntiga: true };
describe('2ª peça em diante pela metade da venda (Gabriel, 28/11/2026)', () => {
  const cat = catalogoSeed;
  const comp = (sku: string, q: string) => {
    const p = cat.obter(sku);
    return { sku, quantidade: q, precoUnitario: p.precoVendaUnitario, custoUnitario: p.custoUnitario, precoTotal: (Number(p.precoVendaUnitario) * Number(q)).toFixed(2), formulaLog: '1 UN' };
  };
  const totais = (its: { componentes: { sku: string; precoTotal: unknown }[] }[]) =>
    its.flatMap((i) => i.componentes.filter((c) => c.sku.startsWith('INS-')).map((c) => `${c.sku}:${String(c.precoTotal)}`));

  it('a instalação mais cara do orçamento paga cheio, as outras pagam a metade da venda', () => {
    const r = precificarInstalacoes([{ componentes: [comp('PER-001', '1'), comp('INS-001', '1')] }, { componentes: [comp('INS-011', '1')] }], cat, ANT);
    expect(totais(r)).toEqual(['INS-001:32.50', 'INS-011:80.00']); // 80 + 32,50 = 112,50
    expect(r[0]!.componentes[0]!.precoTotal).toBe(comp('PER-001', '1').precoTotal); // produto não muda
  });

  it('várias peças no mesmo item: 1 cheia + o resto pela metade', () => {
    expect(totais(precificarInstalacoes([{ componentes: [comp('INS-001', '3')] }], cat, ANT))).toEqual(['INS-001:130.00']); // 65 + 2 x 32,50
  });

  it('uma peça só: valor cheio; rodar de novo dá o mesmo resultado', () => {
    const uma = precificarInstalacoes([{ componentes: [comp('INS-008', '1')] }], cat, ANT);
    expect(totais(uma)).toEqual(['INS-008:90.00']);
    const duas = [{ componentes: [comp('INS-001', '1')] }, { componentes: [comp('INS-004', '1')] }];
    const r1 = precificarInstalacoes(duas, cat, ANT);
    const r2 = precificarInstalacoes(r1, cat, ANT);
    expect(totais(r2)).toEqual(totais(r1));
    expect(r2[0]!.componentes[0]!.formulaLog).toBe('Instalação: 1 com valor reduzido (2ª peça em diante) · 1 UN');
  });

  it('instalação tem custo 0 e a metade vem da venda (mesmo se o cadastro tiver custo)', () => {
    expect(PRODUTOS_SEED.filter((p) => p.sku.startsWith('INS-')).every((p) => Number(p.custoUnitario) === 0)).toBe(true);
    const comCusto = criarCatalogo(PRODUTOS_SEED.map((p) => (p.sku === 'INS-001' ? { ...p, custoUnitario: '65.00' } : p)));
    const c = { ...comp('INS-001', '2'), custoUnitario: '65.00' };
    expect(totais(precificarInstalacoes([{ componentes: [c] }], comCusto, ANT))).toEqual(['INS-001:97.50']); // 65 + 32,50
  });

  it('canaleta, remoção e serviços a combinar ficam fora da regra', () => {
    expect(totais(precificarInstalacoes([{ componentes: [comp('INS-001', '1'), comp('INS-020', '2'), comp('INS-021', '1')] }], cat, ANT)))
      .toEqual(['INS-001:65.00', 'INS-020:50.00', 'INS-021:30.00']);
  });

  it('serviço a combinar pede o valor; custo 0', () => {
    const r = calcularItem({ tipo: 'SERVICO', entrada: { servicos: [{ sku: 'INS-022', quantidade: '1', valor: '120' }] } }, [], cat);
    expect([r.vendaTotal.toFixed(2), r.custoTotal.toFixed(2)]).toEqual(['120.00', '0.00']);
    expect(() => calcularItem({ tipo: 'SERVICO', entrada: { servicos: [{ sku: 'INS-022', quantidade: '1' }] } }, [], cat)).toThrow(/digite o valor/);
  });
});

describe('instalação taxa fixa R$ 35 por peça (Gabriel, 08/12/2026)', () => {
  const cat = catalogoSeed;
  const comp = (sku: string, q: string) => {
    const p = cat.obter(sku);
    return { sku, quantidade: q, precoUnitario: p.precoVendaUnitario, custoUnitario: p.custoUnitario, precoTotal: (Number(p.precoVendaUnitario) * Number(q)).toFixed(2), formulaLog: '1 UN' };
  };
  const totais = (its: { componentes: { sku: string; precoTotal: unknown }[] }[]) =>
    its.flatMap((i) => i.componentes.filter((c) => c.sku.startsWith('INS-')).map((c) => `${c.sku}:${String(c.precoTotal)}`));

  it('3 peças ou mais: R$ 35 por peça, qualquer modelo', () => {
    const itens = [{ componentes: [comp('INS-001', '3')] }, { componentes: [comp('INS-011', '1')] }, { componentes: [comp('INS-008', '2')] }];
    expect(totais(precificarInstalacoes(itens, cat))).toEqual(['INS-001:105.00', 'INS-011:35.00', 'INS-008:70.00']);
    expect(totais(precificarInstalacoes([{ componentes: [comp('INS-001', '1')] }, { componentes: [comp('INS-004', '2')] }], cat))).toEqual(['INS-001:35.00', 'INS-004:70.00']);
  });
  it('até 2 peças: R$ 110,00 no total do orçamento', () => {
    expect(totais(precificarInstalacoes([{ componentes: [comp('INS-001', '1')] }], cat))).toEqual(['INS-001:110.00']);
    expect(totais(precificarInstalacoes([{ componentes: [comp('INS-001', '2')] }], cat))).toEqual(['INS-001:110.00']);
    const duas = precificarInstalacoes([{ componentes: [comp('INS-001', '1')] }, { componentes: [comp('INS-011', '1')] }], cat);
    expect(totais(duas)).toEqual(['INS-001:55.00', 'INS-011:55.00']);
  });
  it('idempotente; avulsos (canaleta/remoção) não mudam; tabela antiga mantém a regra da metade', () => {
    const itens = [{ componentes: [comp('INS-001', '1'), comp('INS-020', '2')] }];
    const r1 = precificarInstalacoes(itens, cat);
    expect(totais(precificarInstalacoes(r1, cat))).toEqual(totais(r1));
    expect(totais(r1)).toEqual(['INS-001:110.00', `INS-020:${comp('INS-020', '2').precoTotal}`]);
    expect(totais(precificarInstalacoes([{ componentes: [comp('INS-001', '3')] }], cat, { tabelaAntiga: true }))).toEqual(['INS-001:130.00']);
  });
});

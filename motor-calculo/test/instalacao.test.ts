import { describe, expect, it } from 'vitest';
import { aplicarRegraInstalacao, comExcecaoInstalacao, excecaoInstalacao } from '../src/instalacao.js';
import { calcularPersiana } from '../src/persiana.js';
import { PRODUTOS_SEED, criarCatalogo } from '../src/catalogo-seed.js';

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

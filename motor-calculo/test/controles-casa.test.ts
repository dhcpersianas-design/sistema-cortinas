import { describe, expect, it } from 'vitest';
import { controlesDaCasa, distribuirControlesCasa, ehItemMotorizado, entradaDoModeloCortina, opcoesDeControle, type ModeloCortina } from '../src/index.js';

const opcoes = opcoesDeControle([
  { sku: 'CTL-1', metadata: { canais: 1 } },
  { sku: 'CTL-6', metadata: { canais: 6 } },
  { sku: 'CTL-16', metadata: { canais: 16 } },
  { sku: 'TEC-001', metadata: {} },
]);
const persiana = (id: string, motor: boolean, extra: Record<string, unknown> = {}) => ({
  id, tipo: 'PERSIANA', entrada: { sku: 'PER-001', acionamento: motor ? 'MOTORIZADO' : 'MANUAL', ...extra },
});

describe('controles da casa toda', () => {
  it('reconhece peça motorizada (persiana motorizada ou cortina com trilho motorizado)', () => {
    expect(ehItemMotorizado(persiana('a', true))).toBe(true);
    expect(ehItemMotorizado(persiana('a', false))).toBe(false);
    expect(ehItemMotorizado({ id: 'c', tipo: 'CORTINA', entrada: { trilhoMotorizado: 'TRM-1' } })).toBe(true);
    expect(ehItemMotorizado({ id: 'c', tipo: 'CORTINA', entrada: {} })).toBe(false);
    expect(opcoes.map((o) => o.sku)).toEqual(['CTL-1', 'CTL-6', 'CTL-16']);
  });

  it('1 peça -> 1 canal; 2 a 6 -> 6 canais; 7 a 16 -> 16 canais', () => {
    const casa = (n: number) => controlesDaCasa(Array.from({ length: n }, (_, i) => persiana(`p${i}`, true)), opcoes)!.sugestao;
    expect(casa(1)).toEqual([{ sku: 'CTL-1', canais: 1, quantidade: 1 }]);
    expect(casa(2)).toEqual([{ sku: 'CTL-6', canais: 6, quantidade: 1 }]);
    expect(casa(6)).toEqual([{ sku: 'CTL-6', canais: 6, quantidade: 1 }]);
    expect(casa(7)).toEqual([{ sku: 'CTL-16', canais: 16, quantidade: 1 }]);
  });

  it('lança o controle só no primeiro item motorizado e zera os outros', () => {
    const itens = [persiana('m', false), persiana('a', true), persiana('b', true, { numPecas: 2 }), { id: 'c', tipo: 'CORTINA', entrada: { trilhoMotorizado: 'TRM-1' } }];
    const r = distribuirControlesCasa(itens, opcoes);
    expect(r[0]).toBe(itens[0]);
    expect(r[1]!.entrada).toMatchObject({ qtdControles: 1, skus: { controle: 'CTL-6' } });
    expect(r[2]!.entrada).toMatchObject({ qtdControles: 0 });
    expect(r[3]!.entrada).toMatchObject({ qtdControles: 0 });
    expect(controlesDaCasa(r, opcoes)!.igual).toBe(true);
  });

  it('sem peça motorizada não muda nada', () => {
    const itens = [persiana('m', false)];
    expect(distribuirControlesCasa(itens, opcoes)).toBe(itens);
    expect(controlesDaCasa(itens, opcoes)).toBeNull();
  });
});

describe('entrada do modelo pronto de cortina', () => {
  const modelo: ModeloCortina = {
    id: '11111111-1111-1111-1111-111111111111', nome: 'Wave Linho + Forro', titulo: 'INTERNO', confeccao: 'WAVE',
    tecidoSku: 'TEC-001', tecidoFator: '2.80', secundarioSku: 'TEC-002', secundarioFator: null,
    trilhoSku: 'TRI-002', trilhoSecundarioSku: 'TRM-STD', acessorios: [{ sku: 'DES-001', aplica: 'PRIMARIO', regra: 'DESLIZANTE' }],
    maoObraSku: 'MOW-0001', instalacaoSku: null, ativo: true,
  };

  it('manual: trilho do modelo, fator do modelo e cópia sem o título interno', () => {
    const e = entradaDoModeloCortina(modelo, { larguraTrilho: '3.00', alturaPronta: '2.60', numFolhas: 2 });
    expect(e).toEqual({
      larguraTrilho: '3.00', alturaPronta: '2.60', numFolhas: 2, barra: '0.20', confeccao: 'WAVE',
      tecido: { sku: 'TEC-001', fator: '2.80' }, forro: { sku: 'TEC-002' }, skus: { trilho: 'TRI-002' },
      modelo: { id: modelo.id, nome: 'Wave Linho + Forro', acessorios: [{ sku: 'DES-001', aplica: 'PRIMARIO', regra: 'DESLIZANTE' }], maoObra: 'MOW-0001' },
    });
    expect(JSON.stringify(e)).not.toContain('INTERNO');
  });

  it('motorizada: sem trilho comum, com trilho do forro do modelo e controle', () => {
    const e = entradaDoModeloCortina(modelo, {
      larguraTrilho: '3.00', alturaPronta: '2.60', numFolhas: 2, fator: '3,0', cores: { 'TEC-001': 'AREIA' },
      motor: { trilhoMotorizado: 'TRM-WAVE', controle: 'CTL-1' },
    });
    expect(e.skus).toEqual({ controle: 'CTL-1' });
    expect(e).toMatchObject({ trilhoMotorizado: 'TRM-WAVE', trilhoMotorizadoForro: 'TRM-STD', qtdControles: 1, tecido: { fator: '3.0' }, cores: { 'TEC-001': 'AREIA' } });
  });
});

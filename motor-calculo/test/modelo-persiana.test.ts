import { describe, expect, it } from 'vitest';
import { calcularItem, catalogoSeed, descricaoComercial, entradaDoModeloPersiana, quantidadeExtra, d, type EntradaItem, type ModeloPersiana } from '../src/index.js';

// PER-001 = rolo tela solar com largura máxima de 2,80 m (catálogo de exemplo).
const modelo: ModeloPersiana = {
  id: '00000000-0000-0000-0000-0000000000aa', nome: 'Rolô Tela Solar manual com bandô', titulo: 'ROLÔ SALA', sku: 'PER-001',
  acionamento: 'MANUAL', modeloAcionamento: null, ladoComando: 'ESQUERDO', sentidoEnrolamento: 'NORMAL', alturaComandoM: '1.50', corComponentes: 'Branco',
  cor: 'Areia', modoMedida: 'PRODUCAO', possuiBando: true, skuBando: null, possuiGuiaLateral: false, adicionais: [],
  extras: [
    { sku: 'ACP-002', regra: 'ML_ALTURA', quantidade: '2' },
    { sku: 'ACP-003', regra: 'PECA', quantidade: '1', recomendado: true },
  ],
  controleSku: null, ativo: true,
};
const calc = (entrada: unknown) => calcularItem({ tipo: 'PERSIANA', entrada } as EntradaItem, [], catalogoSeed);

describe('modelo pronto de persiana', () => {
  it('monta o item só com largura e altura: lado, altura e cor do comando, bandô e itens do modelo', () => {
    const e = entradaDoModeloPersiana(modelo, { largura: '1.20', altura: '1.60' });
    expect(e).toMatchObject({ sku: 'PER-001', acionamento: 'MANUAL', ladoComando: 'ESQUERDO', possuiBando: true, alturaComandoM: '1.50', corComponentes: 'Branco', cores: { 'PER-001': 'Areia' } });
    expect(e.modelo).toEqual({ id: modelo.id, nome: modelo.nome });
    expect(JSON.stringify(e)).not.toContain('ROLÔ SALA'); // o título interno nunca vai para o item
    const r = calc(e);
    const q = (sku: string) => r.componentes.filter((c) => c.sku === sku).map((c) => c.quantidade.toNumber());
    expect(q('ACP-001')).toEqual([1.2]); // bandô na largura
    expect(q('ACP-002')).toEqual([3.2]); // obrigatório: 2 x altura
    expect(q('ACP-003')).toEqual([1]); // recomendado marcado
    expect(r.especificacaoTecnica).toMatchObject({ alturaComandoM: '1.50', corComponentes: 'Branco', ladoComando: 'ESQUERDO', modelo: modelo.nome });
  });

  it('recomendado desmarcado sai; obrigatório fica', () => {
    const r = calc(entradaDoModeloPersiana(modelo, { largura: '1.20', altura: '1.60', semRecomendados: ['ACP-003', 'ACP-002'] }));
    const skus = r.componentes.map((c) => c.sku);
    expect(skus).not.toContain('ACP-003');
    expect(skus).toContain('ACP-002');
  });

  it('largura acima da máxima do tecido: alerta crítico com sugestão de módulos; dividindo, o alerta some e os itens vão por peça', () => {
    const r = calc(entradaDoModeloPersiana(modelo, { largura: '4.00', altura: '1.60' }));
    const a = r.alertas.find((x) => x.codigo === 'LARGURA_EXCEDE_ROLO')!;
    expect(a.severidade).toBe('CRITICO');
    expect(a.pecasSugeridas).toBe(2);
    expect(a.mensagem).toContain('dividir em 2 módulos de 2.00m');
    const r2 = calc(entradaDoModeloPersiana(modelo, { largura: '4.00', altura: '1.60', numPecas: 2 }));
    expect(r2.alertas.map((x) => x.codigo)).not.toContain('LARGURA_EXCEDE_ROLO');
    expect(r2.componentes.find((c) => c.sku === 'ACP-002')!.quantidade.toNumber()).toBe(6.4); // 2 peças x 2 x 1,60
    expect(r2.componentes.find((c) => c.sku === 'ACP-003')!.quantidade.toNumber()).toBe(2);
  });

  it('modelo motorizado leva motor e o controle do modelo', () => {
    const r = calc(entradaDoModeloPersiana({ ...modelo, acionamento: 'MOTORIZADO', controleSku: 'MOT-002', extras: [] }, { largura: '1.20', altura: '1.60' }));
    const skus = r.componentes.map((c) => c.sku);
    expect(skus).toContain('MOT-001');
    expect(skus).toContain('MOT-002');
    expect(descricaoComercial({ tipo: 'PERSIANA', entrada: entradaDoModeloPersiana({ ...modelo, acionamento: 'MOTORIZADO' }, { largura: '1.20', altura: '1.60' }) } as EntradaItem, catalogoSeed))
      .toContain('motorizada');
  });

  it('quantidade dos itens a mais por regra', () => {
    expect(quantidadeExtra({ sku: 'X', regra: 'M2', quantidade: 1 }, d('1.5'), d('2')).toNumber()).toBe(3);
    expect(quantidadeExtra({ sku: 'X', regra: 'ML_LARGURA' }, d('1.234'), d('2')).toNumber()).toBe(1.24);
    expect(quantidadeExtra({ sku: 'X', regra: 'PECA', quantidade: '3' }, d('1'), d('1')).toNumber()).toBe(3);
  });
});

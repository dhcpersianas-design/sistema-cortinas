import { describe, expect, it } from 'vitest';
import { ordenarPorImportancia, passaNoFiltro, situacaoOrcamento } from '../src/situacao.js';

describe('situação do orçamento na lista', () => {
  it('rascunho é Não enviado (1º); enviado, medição e negociação são Aguardando retorno (2º)', () => {
    expect(situacaoOrcamento({ status: 'RASCUNHO' })).toMatchObject({ situacao: 'NAO_ENVIADO', ordem: 1, arquivado: false });
    for (const status of ['ENVIADO', 'AGUARDANDO_MEDICAO', 'EM_NEGOCIACAO']) {
      expect(situacaoOrcamento({ status })).toMatchObject({ situacao: 'AGUARDANDO_RETORNO', ordem: 2 });
    }
  });

  it('pedido fechado com a etapa tirada do andamento do pedido', () => {
    const p = (pedidoStatus: string, instalacaoRealizada: string | null = null) =>
      situacaoOrcamento({ status: 'APROVADO', pedidoStatus, instalacaoRealizada });
    for (const s of ['CONFERENCIA_MEDIDAS', 'AGUARDANDO_SINAL', 'EM_COMPRA', 'EM_PRODUCAO']) expect(p(s).etapa).toBe('EM_PRODUCAO');
    expect(p('PRONTO_ESTOQUE').etapa).toBe('AGUARDANDO_INSTALACAO');
    expect(p('INSTALACAO_AGENDADA').etapa).toBe('AGUARDANDO_INSTALACAO');
    expect(p('INSTALADO_CONCLUIDO').etapa).toBe('ENTREGUE');
    expect(p('INSTALACAO_AGENDADA', '2026-12-01T10:00:00Z').etapa).toBe('ENTREGUE');
    expect(p('EM_PRODUCAO').situacao).toBe('PEDIDO_FECHADO');
  });

  it('aditivo em rascunho continua Pedido fechado (o pedido manda)', () => {
    expect(situacaoOrcamento({ status: 'RASCUNHO', pedidoStatus: 'EM_COMPRA' }).situacao).toBe('PEDIDO_FECHADO');
    expect(situacaoOrcamento({ status: 'RASCUNHO', pedidoId: 'x' }).situacao).toBe('PEDIDO_FECHADO');
  });

  it('perdido, vencido e pedido cancelado: Não fechou, arquivado', () => {
    expect(situacaoOrcamento({ status: 'PERDIDO' })).toMatchObject({ situacao: 'NAO_FECHOU', arquivado: true });
    expect(situacaoOrcamento({ status: 'EXPIRADO' })).toMatchObject({ situacao: 'NAO_FECHOU', arquivado: true });
    expect(situacaoOrcamento({ status: 'APROVADO', pedidoStatus: 'CANCELADO' })).toMatchObject({ situacao: 'NAO_FECHOU', arquivado: true });
  });

  it('filtro padrão esconde os arquivados', () => {
    const perdido = situacaoOrcamento({ status: 'PERDIDO' });
    const rascunho = situacaoOrcamento({ status: 'RASCUNHO' });
    expect(passaNoFiltro(perdido, '')).toBe(false);
    expect(passaNoFiltro(rascunho, 'ATIVOS')).toBe(true);
    expect(passaNoFiltro(perdido, 'ARQUIVADOS')).toBe(true);
    expect(passaNoFiltro(rascunho, 'ARQUIVADOS')).toBe(false);
    expect(passaNoFiltro(perdido, 'TODOS')).toBe(true);
    expect(passaNoFiltro(rascunho, 'NAO_ENVIADO')).toBe(true);
  });

  it('ordena por importância e, no empate, o mais recente primeiro', () => {
    const l = ordenarPorImportancia([
      { id: 'pedido', ordem: 3, atualizadoEm: '2026-11-30T10:00:00Z' },
      { id: 'enviado', ordem: 2, atualizadoEm: '2026-11-30T12:00:00Z' },
      { id: 'rascunho-velho', ordem: 1, atualizadoEm: '2026-11-01T10:00:00Z' },
      { id: 'rascunho-novo', ordem: 1, atualizadoEm: '2026-11-29T10:00:00Z' },
      { id: 'no-aparelho', ordem: 1, atualizadoEm: null },
    ]);
    expect(l.map((x) => x.id)).toEqual(['no-aparelho', 'rascunho-novo', 'rascunho-velho', 'enviado', 'pedido']);
  });
});

describe('quente (09/12/2026)', () => {
  it('amarelo quente sobe para o topo dos amarelos e ganha a marca', () => {
    const q = situacaoOrcamento({ status: 'EM_NEGOCIACAO', quente: true });
    const n = situacaoOrcamento({ status: 'ENVIADO', quente: false });
    expect(q.quente).toBe(true);
    expect(q.ordem).toBeLessThan(n.ordem);
    expect(q.ordem).toBeGreaterThan(situacaoOrcamento({ status: 'RASCUNHO' }).ordem);
  });
  it('quente só vale para amarelo', () => {
    expect(situacaoOrcamento({ status: 'APROVADO', quente: true }).quente).toBeUndefined();
    expect(situacaoOrcamento({ status: 'PERDIDO', quente: true }).quente).toBeUndefined();
  });
});

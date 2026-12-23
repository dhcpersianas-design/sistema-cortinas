import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { tabelas } from '../src/db/schema.js';
import { migrar } from '../src/db/migrar.js';
import { bancoLimpo } from './ajuda.js';

let pool: pg.Pool;
beforeAll(async () => { pool = await bancoLimpo(); });
afterAll(async () => { await pool.end(); });

const contar = async (sql: string) => Number((await pool.query(sql)).rows[0].n);

describe('migrações e seed da especificação', () => {
  it('reaplicar não faz nada', async () => {
    expect(await migrar(pool)).toEqual([]);
  });

  it('carrega categorias, plano de contas, loja única e parâmetros', async () => {
    expect(await contar('SELECT COUNT(*) n FROM categorias_produto')).toBe(25); // 4 principais + Serviços + subcategorias (0011) + Persidress e Trilhos Motorizados (0014)
    expect(await contar('SELECT COUNT(*) n FROM plano_contas')).toBe(27); // 16 da especificação + 4 do financeiro + 1.05 serviços terceirizados (0077) + 5.06 e 5.07 (0081) + 5.08 fatura de cartão (0082) + 1.06 valor fixo e 1.07 comissão (0092) + 3.06 compra de insumos em estoque (0093)
    expect(await contar('SELECT COUNT(*) n FROM lojas')).toBe(1);
    // Ordem pela vigência: fica o valor mais novo de cada chave (o que o sistema usa).
    const { rows } = await pool.query('SELECT chave, valor FROM parametros_sistema ORDER BY chave, vigente_desde');
    expect(Object.fromEntries(rows.map((r) => [r.chave, r.valor]))).toEqual({
      ALERTA_LIMITE_MEI_PCT: '80.0000',
      ALIQUOTA_IMPOSTO_VENDA_PCT: '0.0000',
      DESCONTO_PIX_AUTOMATICO: '0.0000', // 1 na migração 0034; os testes desligam (ajuda.ts)
      GARANTIA_MESES: '12.0000',
      LIMITE_FATURAMENTO_ANUAL_MEI: '110000.0000',
      MARKUP_PADRAO_PCT: '100.0000', // 110 na migração 0036; os testes voltam para 100 (ajuda.ts)
      POS_VENDA_DIAS: '7.0000',
      PRAZO_ENTREGA_DIAS_UTEIS: '12.0000', // 14 na 0004; 12 desde a 0014
      SEMAFORO_AMARELO_MIN_PCT: '35.0000',
      SEMAFORO_VERDE_MIN_PCT: '45.0000',
      REPASSAR_TAXA_CARTAO: '1.0000',
      PARCELAS_SEM_JUROS: '4.0000', // 3 até 0035; 4 desde a 0036 (a antiga fica em PARCELAS_SEM_JUROS_ANTIGA)
      PARCELAS_SEM_JUROS_ANTIGA: '3.0000',
      PIX_DESCONTO_PADRAO_PCT: '5.0000',
      PIX_DESCONTO_RENEGOCIACAO_PCT: '7.0000',
      PIX_DESCONTO_TETO_PCT: '7.0000',
      SINAL_PADRAO_PCT: '50.0000',
      VALIDADE_ORCAMENTO_DIAS: '15.0000',
    });
  });

  it('catálogo de exemplo tem 27 SKUs + os 21 serviços de instalação da tabela real (INS-...) + 5 tipos de barra', async () => {
    expect(await contar('SELECT COUNT(*) n FROM produtos')).toBe(53);
    expect(await contar(`SELECT COUNT(*) n FROM produtos WHERE sku LIKE 'INS-%' AND custo_unitario = 0`)).toBe(21);
  });

  it('status de medição da v1.1: AGUARDANDO_MEDICAO (orçamento) e CONFERENCIA_MEDIDAS (pedido)', async () => {
    const valores = async (tipo: string) => (await pool.query(`SELECT unnest(enum_range(NULL::${tipo}))::text AS v`)).rows.map((r) => r.v);
    expect(await valores('status_orcamento_enum')).toContain('AGUARDANDO_MEDICAO');
    expect(await valores('status_pedido_enum')).toContain('CONFERENCIA_MEDIDAS');
    expect(await valores('status_pedido_enum')).not.toContain('AGUARDANDO_MEDICAO_FINAL');
  });

  it('perfil de usuário aceita os 10 perfis de acesso', async () => {
    const { rows } = await pool.query(`SELECT unnest(enum_range(NULL::perfil_usuario_enum))::text AS p`);
    expect(rows.map((r) => r.p)).toEqual(['ADMIN', 'VENDEDOR', 'GERENTE', 'FINANCEIRO', 'AUXILIAR', 'AGENDA', 'SOCIAL', 'MASTER_VENDAS', 'ATENDENTE', 'PRESENCIAL']);
  });

  it('o mapeamento Drizzle bate com as colunas do banco', async () => {
    for (const t of Object.values(tabelas)) {
      const cfg = getTableConfig(t);
      const { rows } = await pool.query<{ column_name: string }>(
        'SELECT column_name FROM information_schema.columns WHERE table_name = $1', [cfg.name]);
      const noBanco = rows.map((r) => r.column_name).sort();
      expect(cfg.columns.map((c) => c.name).sort(), `tabela ${cfg.name}`).toEqual(noBanco);
    }
  });
});

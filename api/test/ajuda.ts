import { readFileSync } from 'node:fs';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { criarApp } from '../src/app.js';
import type { ConfigWhatsapp } from '../src/config.js';
import { migrar } from '../src/db/migrar.js';
import { OPCOES_FUSO } from '../src/db/conexao.js';
import { ARQUIVO_EXEMPLO } from '../src/scripts/carregar-exemplo.js';
import { gerarHashSenha } from '../src/auth/senha.js';

export const URL_TESTE = process.env.DATABASE_URL_TESTE ?? 'postgres://postgres@127.0.0.1:5432/cortinas_teste';
export const LOJA = '00000000-0000-0000-0000-000000000001';
export const SENHA = 'Senha123';

/** Zera o banco de teste, aplica as migrações e o catálogo de exemplo. */
export async function bancoLimpo(): Promise<pg.Pool> {
  const pool = new pg.Pool({ connectionString: URL_TESTE, options: OPCOES_FUSO });
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrar(pool);
  await tirarTabelasFornecedores(pool);
  await pool.query('DELETE FROM modelos_cortina'); // exemplos das migrações 0027 e 0028 só vale em produção
  await pool.query('DELETE FROM modelos_persiana'); // exemplos da migração 0032 idem
  // Os testes antigos contam o orçamento sem o desconto automático do PIX (migração 0034); o teste
  // desconto-pix.test.ts liga a chave.
  await pool.query("UPDATE parametros_sistema SET valor = 0 WHERE chave = 'DESCONTO_PIX_AUTOMATICO'");
  // Os testes antigos valem para a tabela comercial ANTIGA (migração 0036: preços de antes do markup 110%, PIX
  // automático, até 3x sem juros). Orçamento criado aqui nasce nela; tabela-comercial.test.ts liga a nova.
  await pool.query('ALTER TABLE orcamentos ALTER COLUMN tabela_comercial SET DEFAULT 1');
  // Idem para o markup: os testes de catálogo partem do markup antigo (100%); o 110% está no teste novo.
  await pool.query("UPDATE categorias_produto SET markup_pct = 100 WHERE markup_pct = 110");
  await pool.query('UPDATE produtos SET preco_venda_unitario = preco_venda_v1 WHERE preco_venda_v1 IS NOT NULL');
  await pool.query('UPDATE precos_barra_trilho SET venda = venda_v1 WHERE venda_v1 IS NOT NULL');
  await pool.query("DELETE FROM parametros_sistema WHERE chave = 'MARKUP_PADRAO_PCT' AND vigente_desde > '2026-01-01'");
  await pool.query(readFileSync(ARQUIVO_EXEMPLO, 'utf-8'));
  // Como em produção: a empresa original ganha o logo do sistema na primeira subida.
  await pool.query("UPDATE lojas SET logo_dados = $1, logo_tipo = 'image/png', logo_origem = 'SISTEMA', logo_atualizado_em = NOW() WHERE logo_dados IS NULL", [readFileSync(new URL('../assets/logo-dhc.png', import.meta.url))]);
  return pool;
}

/**
 * Os testes usam o catálogo fictício da especificação: tira os ~500 produtos reais que a
 * migração 0014 cadastra (tabelas do Armazém, Cortineiro e Slim), que só valem em produção.
 */
export async function tirarTabelasFornecedores(pool: pg.Pool) {
  const reais = `SELECT id FROM produtos WHERE sku ~ '^(ARM|COR|SLI)[A-Z]{3}-[0-9]{4}$'`;
  await pool.query(`DELETE FROM precos_barra_trilho WHERE produto_id IN (${reais})`);
  await pool.query(`DELETE FROM historico_precos_produto WHERE produto_id IN (${reais})`);
  await pool.query(`DELETE FROM produtos WHERE id IN (${reais})`);
}

export async function criarUsuario(pool: pg.Pool, u: { email: string; perfil: 'ADMIN' | 'VENDEDOR' | 'GERENTE' | 'MASTER_VENDAS' | 'FINANCEIRO' | 'AUXILIAR' | 'AGENDA' | 'SOCIAL' | 'ATENDENTE' | 'PRESENCIAL'; podeVerCustos?: boolean; ativo?: boolean; lojaId?: string }) {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO usuarios (loja_id, nome, email, senha_hash, perfil, pode_ver_custos, ativo, login)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [u.lojaId ?? LOJA, u.email.split('@')[0], u.email, await gerarHashSenha(SENHA), u.perfil, u.podeVerCustos ?? false, u.ativo ?? true, `${u.email.split('@')[0]}@`],
  );
  return rows[0]!.id;
}

export async function appTeste(limiteLoginPorMinuto = 1000, extra: { pastaBackups?: string; backupsManter?: number; trocaEmpresaAtiva?: boolean; whatsapp?: ConfigWhatsapp } = {}): Promise<FastifyInstance> {
  // Os testes antigos de isolamento criam e trocam de empresa: ligam a troca. separacao-logins.test.ts roda com ela desligada (produção).
  return criarApp({ databaseUrl: URL_TESTE, porta: 0, sessaoDias: 30, cookieSeguro: false, limiteLoginPorMinuto, trocaEmpresaAtiva: true, ...extra }, { log: false });
}

/** Faz login e devolve o cabeçalho Cookie para as próximas chamadas. */
export async function entrar(app: FastifyInstance, email: string, senha = SENHA): Promise<string> {
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, senha } });
  if (r.statusCode !== 200) throw new Error(`login falhou (${r.statusCode}): ${r.body}`);
  const c = r.cookies.find((x) => x.name === 'sessao');
  return `sessao=${c!.value}`;
}

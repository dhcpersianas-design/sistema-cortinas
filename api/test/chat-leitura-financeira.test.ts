import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';
import { publicarAvisoSistema } from '../src/chat/avisos-sistema.js';

/** Permissão por usuário "Lê avisos financeiros" (16/12/2026): só leitura do #Financeiro. Usuários de teste, nunca dados reais. */
let pool: pg.Pool;
let app: FastifyInstance;
const c: Record<string, string> = {};
const id: Record<string, string> = {};
const ch = (k: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: c[k]! }, ...(payload ? { payload } : {}) });
let msgFin = '';

beforeAll(async () => {
  pool = await bancoLimpo();
  for (const [k, perfil] of [['adm', 'ADMIN'], ['leitora', 'MASTER_VENDAS'], ['fun', 'MASTER_VENDAS']] as const) {
    id[k] = await criarUsuario(pool, { email: `${k}@loja.com`, perfil });
  }
  app = await appTeste();
  for (const k of Object.keys(id)) c[k] = await entrar(app, `${k}@loja.com`);
  msgFin = (await publicarAvisoSistema(app.db, { lojaId: LOJA, setor: 'FINANCEIRO', texto: 'Copel vence em 18/12 R$ 350,00' }))[0]!;
});
afterAll(async () => { await app.close(); await pool.end(); });

const canais = async (k: string) => ((await ch(k, 'GET', '/api/chat/conversas')).json().canais as { id: string; podePostar: boolean }[]);

describe('permissão de leitura dos avisos financeiros', () => {
  it('desligada por padrão: Funcionário não vê nada', async () => {
    expect(await canais('leitora')).toEqual([]);
    expect((await ch('leitora', 'GET', '/api/chat/mensagens?conversa=financeiro')).statusCode).toBe(403);
  });

  it('só o Presidente liga a permissão (e ela vale sem relogar)', async () => {
    expect((await ch('fun', 'PATCH', `/api/usuarios/${id.leitora}`, { lerAvisosFinanceiros: true })).statusCode).toBe(403);
    const r = await ch('adm', 'PATCH', `/api/usuarios/${id.leitora}`, { lerAvisosFinanceiros: true });
    expect(r.statusCode).toBe(200);
    expect(r.json().usuario.lerAvisosFinanceiros).toBe(true);
  });

  it('ligada: lê só #Financeiro, em lista, mensagens, busca e mensagem avulsa', async () => {
    const lista = await canais('leitora');
    expect(lista.map((x) => x.id)).toEqual(['financeiro']);
    expect(lista[0]!.podePostar).toBe(false);
    const msgs = (await ch('leitora', 'GET', '/api/chat/mensagens?conversa=financeiro')).json().mensagens as { texto: string; sistema: boolean }[];
    expect(msgs.map((m) => m.texto)).toEqual(['Copel vence em 18/12 R$ 350,00']);
    expect(msgs[0]!.sistema).toBe(true);
    expect((await ch('leitora', 'GET', '/api/chat/busca?q=Copel')).json().mensagens).toHaveLength(1);
    expect((await ch('leitora', 'GET', `/api/chat/mensagem/${msgFin}`)).statusCode).toBe(200);
    // demais canais seguem fechados (inclui #Geral, que recebe a mesma cópia do aviso)
    for (const canal of ['geral', 'avisos', 'vendas', 'agenda', 'social']) {
      expect((await ch('leitora', 'GET', `/api/chat/mensagens?conversa=${canal}`)).statusCode).toBe(403);
    }
    expect((await ch('leitora', 'GET', '/api/chat/busca?q=Copel&conversa=geral')).statusCode).toBe(403);
  });

  it('não escreve: nada de enviar, arquivo, digitando, resolver ou apagar no #Financeiro', async () => {
    expect((await ch('leitora', 'POST', '/api/chat/mensagens', { conversa: 'financeiro', texto: 'oi' })).statusCode).toBe(403);
    expect((await ch('leitora', 'POST', '/api/chat/digitando', { conversa: 'financeiro' })).statusCode).toBe(403);
    expect((await ch('leitora', 'POST', `/api/chat/mensagens/${msgFin}/resolver`, { resolvida: true })).statusCode).toBe(403);
    expect((await ch('leitora', 'DELETE', `/api/chat/mensagens/${msgFin}`)).statusCode).toBe(403);
    const arq = await app.inject({ method: 'POST', url: '/api/chat/arquivos?conversa=financeiro&nome=a.pdf', headers: { cookie: c.leitora!, 'content-type': 'application/octet-stream' }, payload: Buffer.from('%PDF-1.4 teste teste') });
    expect(arq.statusCode).toBe(403);
    // a mensagem continua intacta e conversa direta segue normal
    expect((await ch('adm', 'GET', '/api/chat/mensagens?conversa=financeiro')).json().mensagens[0].texto).toContain('Copel');
    expect((await ch('leitora', 'POST', '/api/chat/mensagens', { conversa: `d:${id.fun}`, texto: 'oi' })).statusCode).toBe(201);
  });

  it('recebe o aviso ao vivo só do #Financeiro e a conta de outro funcionário continua sem acesso', async () => {
    expect(await canais('fun')).toEqual([]);
    expect((await ch('fun', 'GET', '/api/chat/mensagens?conversa=financeiro')).statusCode).toBe(403);
    expect((await ch('fun', 'GET', `/api/chat/mensagem/${msgFin}`)).statusCode).toBe(404);
  });

  it('aviso de outra empresa não aparece, e o Presidente desliga a permissão', async () => {
    const { rows } = await pool.query("INSERT INTO lojas (nome, codigo_numeracao) VALUES ('Empresa B', '000077') RETURNING id");
    await publicarAvisoSistema(app.db, { lojaId: rows[0].id as string, setor: 'FINANCEIRO', texto: 'Aviso da empresa B' });
    const textos = (await ch('leitora', 'GET', '/api/chat/busca?q=Aviso')).json().mensagens;
    expect(textos).toHaveLength(0);
    await ch('adm', 'PATCH', `/api/usuarios/${id.leitora}`, { lerAvisosFinanceiros: false });
    expect(await canais('leitora')).toEqual([]);
    expect((await ch('leitora', 'GET', '/api/chat/mensagens?conversa=financeiro')).statusCode).toBe(403);
  });
});

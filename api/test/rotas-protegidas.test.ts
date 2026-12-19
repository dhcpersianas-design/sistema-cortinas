import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

/** Auditoria: toda rota da API exige login (menos as públicas) e as de administração recusam o vendedor. */
let pool: pg.Pool;
let app: FastifyInstance;
let vend: string;
const PUBLICAS = new Set(['POST /api/auth/login', 'POST /api/auth/logout', 'POST /api/auth/redefinir-senha-presidente', 'GET /api/saude', 'GET /api/app-icone/info', 'GET /api/app-icone/:lojaId/:tam', 'GET /api/whatsapp/logo-cartao/:lojaId']);
const PUBLICAS_TOKEN = ['/api/propostas/', '/api/documentos/'];
const SO_ADMIN = [
  'GET /api/usuarios', 'POST /api/usuarios', 'PATCH /api/usuarios/x', 'POST /api/empresas', 'PUT /api/empresa', 'PUT /api/empresa/cor',
  'PUT /api/empresa/logo', 'DELETE /api/empresa/logo', 'PUT /api/empresa/muse', 'PUT /api/empresa/muse-foto', 'DELETE /api/empresa/muse-foto', 'GET /api/empresas', 'POST /api/auth/empresa',
  'GET /api/admin/backups', 'POST /api/admin/backups', 'GET /api/config-pdf', 'PUT /api/config-pdf',
  'GET /api/financeiro/resumo', 'GET /api/financeiro/config', 'PUT /api/financeiro/taxas', 'PUT /api/financeiro/parametros',
  'GET /api/relatorios', 'GET /api/compras', 'GET /api/servicos-terceirizados', 'GET /api/tabela-instalacao',
];

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'vendedor@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  await app.ready();
  vend = await entrar(app, 'vendedor@loja.com');
});
afterAll(async () => { await app.close(); await pool.end(); });


describe('proteção das rotas', () => {
  it('sem login, toda rota da API responde 401 (exceto as públicas)', async () => {
    const achadas: string[] = [];
    // Lê as definições de rota direto do código (a árvore impressa do Fastify agrupa prefixos e perde linhas).
    const registradas: { method: string; url: string }[] = [];
    const pasta = fileURLToPath(new URL('../src/', import.meta.url));
    for (const arq of [...readdirSync(join(pasta, 'rotas')).map((f) => join(pasta, 'rotas', f)).filter((f) => !f.endsWith('permissoes-gerente.ts') && !f.endsWith('manual-robo.ts')), join(pasta, 'app.ts')]) { // permissoes-gerente.ts e manual-robo.ts: rotas desativadas (09/12/2026)
      for (const m of readFileSync(arq, 'utf8').matchAll(/app\.(get|post|put|patch|delete)(?:<[^(]*>)?\(\s*'(\/api\/[^']*)'/g)) registradas.push({ method: m[1]!.toUpperCase(), url: m[2]! });
    }
    expect(registradas.length).toBeGreaterThan(65);
    for (const r of registradas) {
      const metodo = r.method as string;
      if (PUBLICAS.has(`${metodo} ${r.url}`) || PUBLICAS_TOKEN.some((p) => r.url.startsWith(p))) continue;
      const url = r.url.replace(/:[a-zA-Z]+/g, '00000000-0000-4000-8000-000000000000');
      const resp = await app.inject({ method: metodo as 'GET', url, payload: metodo === 'GET' || metodo === 'DELETE' ? undefined : {} });
      if (resp.statusCode !== 401) achadas.push(`${metodo} ${r.url} -> ${resp.statusCode}`);
    }
    expect(achadas).toEqual([]);
  });

  it('vendedor é recusado (403) nas rotas de administração', async () => {
    const erradas: string[] = [];
    for (const item of SO_ADMIN) {
      const [metodo, url] = item.split(' ') as [string, string];
      const r = await app.inject({ method: metodo as 'GET', url: url.replace('/x', '/00000000-0000-4000-8000-000000000000'), headers: { cookie: vend }, payload: metodo === 'GET' ? undefined : {} });
      if (r.statusCode !== 403) erradas.push(`${item} -> ${r.statusCode}`);
    }
    expect(erradas).toEqual([]);
  });
});

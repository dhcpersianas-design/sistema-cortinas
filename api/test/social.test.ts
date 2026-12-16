import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

/** Social Mídia (09/12/2026): usuários e arquivos de teste, nunca dados reais. */
let pool: pg.Pool;
let app: FastifyInstance;
let pasta: string;
const c: Record<string, string> = {};
const ch = (k: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: c[k]! }, ...(payload ? { payload } : {}) });
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 7)]);
const ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(40, 1)]);
const enviar = (k: string, nome: string, corpo: Buffer, extra = '') =>
  app.inject({ method: 'POST', url: `/api/social/arquivos?nome=${encodeURIComponent(nome)}${extra}`, headers: { cookie: c[k]!, 'content-type': 'application/octet-stream' }, payload: corpo });

beforeAll(async () => {
  pasta = mkdtempSync(join(tmpdir(), 'social-'));
  process.env.SOCIAL_PASTA = pasta;
  pool = await bancoLimpo();
  for (const [k, perfil] of [['adm', 'ADMIN'], ['ger', 'GERENTE'], ['soc', 'SOCIAL'], ['ven', 'VENDEDOR'], ['fin', 'FINANCEIRO']] as const) {
    await criarUsuario(pool, { email: `${k}@loja.com`, perfil });
  }
  app = await appTeste();
  for (const k of ['adm', 'ger', 'soc', 'ven', 'fin']) c[k] = await entrar(app, `${k}@loja.com`);
});
afterAll(async () => { await app.close(); await pool.end(); rmSync(pasta, { recursive: true, force: true }); delete process.env.SOCIAL_PASTA; });

describe('Social Mídia: acesso por perfil', () => {
  it('só Admin, Gerente e Social Mídia entram; sem login nada abre', async () => {
    expect((await ch('adm', 'GET', '/api/social/postagens')).statusCode).toBe(200);
    expect((await ch('ger', 'GET', '/api/social/postagens')).statusCode).toBe(200);
    expect((await ch('soc', 'GET', '/api/social/postagens')).statusCode).toBe(200);
    for (const k of ['ven', 'fin']) {
      expect((await ch(k, 'GET', '/api/social/postagens')).statusCode).toBe(403);
      expect((await ch(k, 'POST', '/api/social/postagens', { titulo: 'x', rede: 'INSTAGRAM' })).statusCode).toBe(403);
    }
    expect((await app.inject({ method: 'GET', url: '/api/social/postagens' })).statusCode).toBe(401);
  });
  it('Gerente cria postagem (só o Presidente publica); Social Mídia não vê clientes, orçamentos, preços nem financeiro', async () => {
    expect((await ch('ger', 'POST', '/api/social/postagens', { titulo: 'x', rede: 'INSTAGRAM' })).statusCode).toBe(201);
    for (const url of ['/api/clientes', '/api/orcamentos', '/api/financeiro/lancamentos', '/api/catalogo/produtos', '/api/usuarios', '/api/pedidos']) {
      expect((await ch('soc', 'GET', url)).statusCode, url).toBe(403);
    }
  });
  it('canal Social Mídia no chat: só o Presidente (16/12/2026); os demais perfis não veem canais', async () => {
    const ids = async (k: string) => ((await ch(k, 'GET', '/api/chat/conversas')).json().canais as { id: string }[]).map((x) => x.id);
    expect(await ids('soc')).toEqual([]);
    expect(await ids('adm')).toContain('social');
    expect(await ids('ven')).not.toContain('social');
    expect((await ch('fin', 'POST', '/api/chat/mensagens', { conversa: 'social', texto: 'oi' })).statusCode).toBe(403);
    expect((await ch('soc', 'POST', '/api/chat/mensagens', { conversa: 'social', texto: 'oi' })).statusCode).toBe(403);
    expect((await ch('adm', 'POST', '/api/chat/mensagens', { conversa: 'social', texto: 'oi' })).statusCode).toBe(201);
  });
});

describe('Social Mídia: arquivos', () => {
  let fotoId = ''; let zipId = '';
  it('envia foto e .zip para o disco, com produto e ambiente, e baixa de volta', async () => {
    const f = await enviar('soc', 'Sala Wave.jpg', JPEG, '&produto=Cortina%20Wave&ambiente=Sala');
    expect(f.statusCode).toBe(201);
    fotoId = f.json().arquivo.id;
    expect(f.json().arquivo).toMatchObject({ tipo: 'FOTO', produto: 'Cortina Wave', ambiente: 'Sala', tamanho: JPEG.length });
    const z = await enviar('soc', 'carrossel.zip', ZIP);
    expect(z.statusCode).toBe(201);
    zipId = z.json().arquivo.id;
    const b = await ch('soc', 'GET', `/api/social/arquivos/${fotoId}/baixar`);
    expect(b.statusCode).toBe(200);
    expect(b.headers['content-disposition']).toContain('attachment');
    expect(b.rawPayload.equals(JPEG)).toBe(true);
    expect((await ch('soc', 'GET', `/api/social/arquivos/${fotoId}/baixar?ver=1`)).headers['content-disposition']).toContain('inline');
    expect((await ch('ger', 'GET', `/api/social/arquivos/${zipId}/baixar`)).statusCode).toBe(200);
    expect((await ch('ven', 'GET', `/api/social/arquivos/${zipId}/baixar`)).statusCode).toBe(403);
  });
  it('busca por produto/ambiente', async () => {
    expect((await ch('soc', 'GET', '/api/social/arquivos?q=wave')).json().arquivos).toHaveLength(1);
    expect((await ch('soc', 'GET', '/api/social/arquivos?q=quarto')).json().arquivos).toHaveLength(0);
    expect((await ch('soc', 'GET', '/api/social/arquivos?tipo=ZIP')).json().arquivos).toHaveLength(1);
  });
  it('recusa tipo errado, conteúdo falso, vazio e arquivo grande demais; nada fica no disco', async () => {
    expect((await enviar('soc', 'virus.exe', JPEG)).statusCode).toBe(400);
    expect((await enviar('soc', 'falsa.jpg', Buffer.alloc(100, 65))).statusCode).toBe(400);
    expect((await enviar('soc', 'vazia.jpg', Buffer.alloc(0))).statusCode).toBe(400);
    const grande = Buffer.concat([JPEG, Buffer.alloc(15 * 1024 * 1024)]);
    expect((await enviar('soc', 'enorme.jpg', grande)).statusCode).toBe(413);
    expect((await ch('soc', 'GET', '/api/social/arquivos')).json().arquivos).toHaveLength(2);
    expect((await enviar('ven', 'a.jpg', JPEG)).statusCode).toBe(403);
  });
  it('fluxo da postagem: pacote completo, enviar ao Presidente e só ele publica', async () => {
    const nova = await ch('soc', 'POST', '/api/social/postagens', { titulo: 'Cortina Wave na sala', rede: 'INSTAGRAM', formato: 'CARROSSEL', legenda: '', arquivos: [fotoId, zipId] });
    expect(nova.statusCode).toBe(201);
    const id = nova.json().postagem.id;
    expect(nova.json().postagem).toMatchObject({ status: 'IDEIA', qtdArquivos: 2, capaId: fotoId });
    const incompleto = await ch('soc', 'POST', `/api/social/postagens/${id}/status`, { status: 'ENVIADO' });
    expect(incompleto.statusCode).toBe(409);
    expect(incompleto.json().erro).toContain('legenda');
    expect(incompleto.json().erro).toContain('data');
    const ed = await ch('soc', 'PUT', `/api/social/postagens/${id}`, { titulo: 'Cortina Wave na sala', rede: 'INSTAGRAM', formato: 'CARROSSEL', legenda: 'Sala nova ✨', dataPostagem: '2026-12-15', horario: '19:30', arquivos: [fotoId, zipId] });
    expect(ed.statusCode).toBe(200);
    expect((await ch('soc', 'POST', `/api/social/postagens/${id}/status`, { status: 'APROVADO' })).statusCode).toBe(200);
    const env = await ch('soc', 'POST', `/api/social/postagens/${id}/status`, { status: 'ENVIADO' });
    expect(env.statusCode).toBe(200);
    expect(env.json().postagem.enviadoEm).toBeTruthy();
    expect((await ch('soc', 'POST', `/api/social/postagens/${id}/status`, { status: 'PUBLICADO' })).statusCode).toBe(403);
    // Pacote com o Presidente: o Social não apaga o arquivo; editar devolve para produção.
    expect((await ch('soc', 'DELETE', `/api/social/arquivos/${fotoId}`)).statusCode).toBe(409);
    const pub = await ch('adm', 'POST', `/api/social/postagens/${id}/status`, { status: 'PUBLICADO' });
    expect(pub.statusCode).toBe(200);
    expect(pub.json().postagem).toMatchObject({ status: 'PUBLICADO', publicadoPor: 'adm' });
    expect((await ch('soc', 'PUT', `/api/social/postagens/${id}`, { titulo: 'novo', rede: 'INSTAGRAM' })).statusCode).toBe(409);
    expect((await ch('soc', 'DELETE', `/api/social/postagens/${id}`)).statusCode).toBe(403);
    const log = await pool.query("SELECT acao FROM auditoria_log WHERE tipo = 'SOCIAL' ORDER BY id");
    const acoes = log.rows.map((r) => r.acao);
    expect(acoes).toContain('Postagem criada');
    expect(acoes).toContain('Postagem marcada como "Enviado ao Presidente"');
    expect(acoes).toContain('Postagem marcada como "Publicado"');
    expect(acoes.filter((a) => a === 'Arquivo enviado ao banco de conteúdo').length).toBe(2);
  });
  it('editar um pacote já enviado devolve para "Em produção"', async () => {
    const p = (await ch('soc', 'POST', '/api/social/postagens', { titulo: 'Status', rede: 'WHATSAPP_STATUS', legenda: 'Oi', dataPostagem: '2026-12-16', horario: '09:00', arquivos: [zipId] })).json().postagem;
    expect((await ch('soc', 'POST', `/api/social/postagens/${p.id}/status`, { status: 'ENVIADO' })).statusCode).toBe(200);
    const ed = await ch('soc', 'PUT', `/api/social/postagens/${p.id}`, { titulo: 'Status 2', rede: 'WHATSAPP_STATUS', legenda: 'Oi!', dataPostagem: '2026-12-16', horario: '09:00', arquivos: [zipId] });
    expect(ed.json()).toMatchObject({ voltouParaProducao: true });
    expect(ed.json().postagem.status).toBe('EM_PRODUCAO');
  });
  it('publicar vale de qualquer status, sem sequência nem pacote completo', async () => {
    const p = (await ch('soc', 'POST', '/api/social/postagens', { titulo: 'Direto', rede: 'INSTAGRAM', dataPostagem: '2026-12-20' })).json().postagem;
    expect(p.status).toBe('IDEIA');
    const direto = await ch('adm', 'POST', `/api/social/postagens/${p.id}/status`, { status: 'PUBLICADO' });
    expect(direto.statusCode).toBe(200);
    expect(direto.json().postagem).toMatchObject({ status: 'PUBLICADO', publicadoPor: 'adm' });
  });
  it('calendário filtra por período e status', async () => {
    const r = await ch('soc', 'GET', '/api/social/postagens?de=2026-12-15&ate=2026-12-15&status=PUBLICADO');
    expect(r.json().postagens).toHaveLength(1);
  });
  it('limpeza de antigos: só o Presidente, só publicadas há mais de 90 dias', async () => {
    expect((await ch('soc', 'GET', '/api/social/arquivos-antigos')).statusCode).toBe(403);
    expect((await ch('adm', 'GET', '/api/social/arquivos-antigos')).json().quantidade).toBe(0);
    await pool.query("UPDATE social_postagens SET publicado_em = NOW() - interval '91 days' WHERE status = 'PUBLICADO'");
    const prev = (await ch('adm', 'GET', '/api/social/arquivos-antigos')).json();
    expect(prev.quantidade).toBe(1); // a foto só está na postagem publicada há 91 dias; o .zip também está numa em produção
  });
  it('apagar os antigos tira o arquivo do disco e do banco de conteúdo', async () => {
    const [{ id }] = (await pool.query("SELECT a.id FROM social_arquivos a WHERE a.tipo = 'FOTO' AND a.apagado_em IS NULL")).rows;
    const ficha = (await pool.query("SELECT loja_id, extensao FROM social_arquivos WHERE id = $1", [id])).rows[0];
    const caminho = join(pasta, ficha.loja_id, `${id}.${ficha.extensao}`);
    expect(existsSync(caminho)).toBe(true);
    expect((await ch('adm', 'POST', '/api/social/arquivos-antigos/apagar')).json().apagados).toBe(1);
    expect(existsSync(caminho)).toBe(false);
    expect((await ch('soc', 'GET', `/api/social/arquivos/${id}/baixar`)).statusCode).toBe(404);
  });
});

describe('Social Mídia: campanhas', () => {
  it('cria campanha, anota resultados à mão e liga a postagem; Gerente só vê', async () => {
    const n = await ch('soc', 'POST', '/api/social/campanhas', { nome: 'Verão 2027', meta: '30 contatos', inicio: '2026-12-10', fim: '2027-01-10' });
    expect(n.statusCode).toBe(201);
    const id = n.json().campanha.id;
    const e = await ch('soc', 'PUT', `/api/social/campanhas/${id}`, { nome: 'Verão 2027', meta: '30 contatos', inicio: '2026-12-10', fim: '2027-01-10', alcance: 1200, curtidas: 80, mensagens: 9, resultados: 'Boa em Stories' });
    expect(e.json().campanha).toMatchObject({ alcance: 1200, mensagens: 9 });
    expect((await ch('soc', 'POST', '/api/social/campanhas', { nome: 'x', inicio: '2027-01-10', fim: '2026-12-10' })).statusCode).toBe(400);
    const p = await ch('soc', 'POST', '/api/social/postagens', { titulo: 'Da campanha', rede: 'FACEBOOK', campanhaId: id });
    expect(p.json().postagem.campanha).toBe('Verão 2027');
    expect((await ch('ger', 'GET', '/api/social/campanhas')).json().campanhas[0].postagens).toBe(1);
    expect((await ch('ger', 'PUT', `/api/social/campanhas/${id}`, { nome: 'x' })).statusCode).toBe(200);
    expect((await ch('ven', 'GET', '/api/social/campanhas')).statusCode).toBe(403);
    expect((await ch('soc', 'DELETE', `/api/social/campanhas/${id}`)).statusCode).toBe(200);
  });
});

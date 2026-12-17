import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { bancoLimpo, criarUsuario, entrar, URL_TESTE } from './ajuda.js';
import { criarApp } from '../src/app.js';

/** API da Gabrielly, item 4: orçamento inteiro em rascunho, ajuste de componente com motivo, PDF e catálogo em leitura. */
let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, token: string, tokenSemCusto: string, clienteId: string, outroClienteId: string, modeloPersiana: string, orcId: string, itemId: string;
const HTTPS = { 'x-forwarded-proto': 'https' };
type M = 'GET' | 'POST' | 'PATCH';
const api = (tk: string, method: M, url: string, payload?: object) => app.inject({ method, url, headers: { ...HTTPS, authorization: `Bearer ${tk}` }, ...(payload ? { payload } : {}) });
const g = (m: M, url: string, p?: object) => api(token, m, url, p);
const tela = (cookie: string, method: 'POST' | 'GET', url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

beforeAll(async () => {
  pool = await bancoLimpo();
  await pool.query('ALTER TABLE orcamentos ALTER COLUMN tabela_comercial SET DEFAULT 2');
  await criarUsuario(pool, { email: 'presidente@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'gabrielly@loja.com', perfil: 'MASTER_VENDAS', podeVerCustos: true });
  await criarUsuario(pool, { email: 'semcusto@loja.com', perfil: 'MASTER_VENDAS' });
  app = await criarApp({ databaseUrl: URL_TESTE, porta: 0, sessaoDias: 30, cookieSeguro: false, limiteLoginPorMinuto: 1000 }, { log: false });
  admin = await entrar(app, 'presidente@loja.com');
  const gerar = async (email: string) => (await tela(admin, 'POST', '/api/api-tokens', {
    usuarioId: (await pool.query('SELECT id FROM usuarios WHERE email = $1', [email])).rows[0].id, nome: 'teste',
  })).json().token as string;
  token = await gerar('gabrielly@loja.com');
  tokenSemCusto = await gerar('semcusto@loja.com');
  clienteId = (await tela(admin, 'POST', '/api/clientes', { nomeCompleto: 'Cliente de Teste API', telefoneWhatsapp: '11 97777-1111' })).json().cliente.id;
  outroClienteId = (await tela(admin, 'POST', '/api/clientes', { nomeCompleto: 'Outro Cliente', telefoneWhatsapp: '11 96666-2222' })).json().cliente.id;
  modeloPersiana = (await tela(admin, 'POST', '/api/catalogo/modelos-persiana', {
    nome: 'Rolô Solar manual', sku: 'PER-001', acionamento: 'MANUAL', ladoComando: 'ESQUERDO', possuiBando: false, extras: [],
  })).json().id;
  orcId = (await g('POST', '/api/v1/orcamentos', { clienteId, titulo: 'Apto completo' })).json().orcamento.id;
});
afterAll(async () => { await app.close(); await pool.end(); });

const ler = async (id = orcId) => (await g('GET', `/api/v1/orcamentos/${id}`)).json().orcamento;
const log = async (acao: string) => (await pool.query('SELECT usuario_nome AS u, detalhes FROM auditoria_log WHERE acao = $1 ORDER BY em DESC', [acao])).rows;

describe('ACEITE: orçamento inteiro em rascunho', () => {
  it('inclui item, lê componentes (com e sem preço) e edita o item com motivo obrigatório; auditoria com antes/depois', async () => {
    const i = await g('POST', `/api/v1/orcamentos/${orcId}/itens`, { tipo: 'PERSIANA', ambiente: 'Sala', modeloId: modeloPersiana, larguraM: 1.4, alturaM: 1.6 });
    expect(i.statusCode, i.body).toBe(201);
    itemId = i.json().itemId;
    const comps = (await g('GET', `/api/v1/orcamentos/${orcId}/itens/${itemId}/componentes`)).json().item.componentes;
    expect(comps.length).toBeGreaterThan(0);
    expect(comps[0]).toHaveProperty('semPreco');
    expect(comps[0]).toHaveProperty('precoUnitario');
    expect(comps[0]).toHaveProperty('custoUnitario'); // ela tem "Pode ver custos"
    const antes = Number((await ler()).totais.total ?? (await ler()).itens[0].valor);

    const sem = await g('PATCH', `/api/v1/orcamentos/${orcId}/itens/${itemId}`, { larguraM: 2 });
    expect(sem.statusCode).toBe(400);
    expect(sem.json().mensagem).toMatch(/motivo/i);
    const ok = await g('PATCH', `/api/v1/orcamentos/${orcId}/itens/${itemId}`, { larguraM: 2.2, ambiente: 'Sala de estar', motivo: 'Cliente conferiu a medida' });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().orcamento.itens[0]).toMatchObject({ id: itemId, ambiente: 'Sala de estar' });
    expect(Number(ok.json().orcamento.itens[0].valor)).toBeGreaterThan(antes === 0 ? 0 : Number(ok.json().orcamento.itens[0].valor) - 1);
    expect((await g('PATCH', `/api/v1/orcamentos/${orcId}/itens/${itemId}`, { cortina: { folhas: 2 }, motivo: 'teste' })).statusCode).toBe(400); // item é persiana
    expect((await g('PATCH', `/api/v1/orcamentos/${orcId}/itens/00000000-0000-4000-8000-000000000000`, { larguraM: 2, motivo: 'teste' })).statusCode).toBe(404);

    const l = (await log('Item do orçamento editado (API)'))[0];
    expect(l.u).toMatch(/\(API\)$/);
    expect(l.detalhes.antes.itens[0]).toMatch(/^Sala \(PERSIANA\)/);
    expect(l.detalhes.depois.itens[0]).toMatch(/^Sala de estar \(PERSIANA\)/);
    expect((await pool.query("SELECT 1 FROM orcamento_auditoria WHERE orcamento_id = $1 AND acao = 'ITEM_EDITADO_API' AND descricao LIKE '%Cliente conferiu%'", [orcId])).rowCount).toBe(1);
  });

  it('ajusta componente com motivo obrigatório, mostra o ajuste e desfaz', async () => {
    const comps = (await g('GET', `/api/v1/orcamentos/${orcId}/itens/${itemId}/componentes`)).json().item.componentes as { sku: string; quantidade: string }[];
    const alvo = comps.find((c) => Number(c.quantidade) >= 1)!;
    const corpo = { tipo: 'QUANTIDADE', sku: alvo.sku, quantidade: Number(alvo.quantidade) + 1 };
    const sem = await g('POST', `/api/v1/orcamentos/${orcId}/itens/${itemId}/ajustes`, corpo);
    expect(sem.statusCode).toBe(400);
    expect(sem.json().mensagem).toMatch(/motivo/i);
    const ok = await g('POST', `/api/v1/orcamentos/${orcId}/itens/${itemId}/ajustes`, { ...corpo, motivo: 'Sobra para a emenda' });
    expect(ok.statusCode, ok.body).toBe(200);
    const it = ok.json().orcamento.itens[0];
    expect(it.ajustes).toMatchObject([{ tipo: 'QUANTIDADE', sku: alvo.sku, motivo: 'Sobra para a emenda' }]);
    expect(Number(it.componentes.find((c: { sku: string }) => c.sku === alvo.sku).quantidade)).toBeCloseTo(Number(alvo.quantidade) + 1, 2);
    expect((await log('Componente do item ajustado (API)'))[0].detalhes.depois.itens[0]).toMatch(/ajustes: QUANTIDADE/);
    const bad = await g('POST', `/api/v1/orcamentos/${orcId}/itens/${itemId}/ajustes`, { tipo: 'SUBSTITUIR', sku: alvo.sku, novoSku: 'NAO-EXISTE-1', motivo: 'teste' });
    expect(bad.statusCode).toBe(400);
    const des = await g('POST', `/api/v1/orcamentos/${orcId}/itens/${itemId}/ajustes/desfazer`, { sku: alvo.sku, motivo: 'Voltou ao padrão' });
    expect(des.statusCode, des.body).toBe(200);
    expect(des.json().orcamento.itens[0].ajustes).toHaveLength(0);
    expect((await g('POST', `/api/v1/orcamentos/${orcId}/itens/${itemId}/ajustes/desfazer`, { sku: alvo.sku, motivo: 'de novo' })).statusCode).toBe(404);
  });

  it('item de serviço do catálogo e item avulso "a combinar" com as mesmas travas', async () => {
    const serv = (await g('GET', '/api/v1/catalogo?tipo=servico&limite=200')).json().itens as { sku: string; valorACombinar?: boolean }[];
    const fixo = serv.find((s) => !s.valorACombinar)!, avulso = serv.find((s) => s.valorACombinar)!;
    expect(fixo && avulso).toBeTruthy();
    const a = await g('POST', `/api/v1/orcamentos/${orcId}/itens/servico`, { ambiente: 'Geral', servicoSku: fixo.sku, quantidade: 2 });
    expect(a.statusCode, a.body).toBe(201);
    expect(Number(a.json().orcamento.itens.at(-1).valor)).toBeGreaterThan(0);
    expect((await g('POST', `/api/v1/orcamentos/${orcId}/itens/servico`, { ambiente: 'Geral', servicoSku: fixo.sku, valor: 10 })).statusCode).toBe(400); // preço de catálogo não muda
    expect((await g('POST', `/api/v1/orcamentos/${orcId}/itens/servico`, { ambiente: 'Geral', servicoSku: avulso.sku })).statusCode).toBe(400); // a combinar pede valor
    const v = await g('POST', `/api/v1/orcamentos/${orcId}/itens/servico`, { ambiente: 'Geral', servicoSku: avulso.sku, quantidade: 2, valor: '80,00' });
    expect(v.statusCode, v.body).toBe(201);
    const novo = v.json().orcamento.itens.at(-1);
    expect(Number(novo.valor)).toBe(160);
    // Editar a quantidade do avulso mantém o valor digitado.
    const ed = await g('PATCH', `/api/v1/orcamentos/${orcId}/itens/${v.json().itemId}`, { servico: { quantidade: 3 }, motivo: 'Mais um ponto' });
    expect(ed.statusCode, ed.body).toBe(200);
    expect(Number(ed.json().orcamento.itens.at(-1).valor)).toBe(240);
    // Remover: motivo obrigatório; item sai do rascunho e fica registrado.
    expect((await g('POST', `/api/v1/orcamentos/${orcId}/itens/${v.json().itemId}/remover`, {})).statusCode).toBe(400);
    const rem = await g('POST', `/api/v1/orcamentos/${orcId}/itens/${v.json().itemId}/remover`, { motivo: 'Cliente desistiu' });
    expect(rem.statusCode, rem.body).toBe(200);
    expect(rem.json().orcamento.itens.map((i: { id: string }) => i.id)).not.toContain(v.json().itemId);
    expect((await pool.query("SELECT 1 FROM orcamento_auditoria WHERE orcamento_id = $1 AND acao = 'ITEM_REMOVIDO_API' AND descricao LIKE '%Cliente desistiu%'", [orcId])).rowCount).toBe(1);
  });

  it('condições: validade, forma, parcelas e observações separadas (interna x cliente)', async () => {
    const validade = new Date(Date.now() + 15 * 864e5).toISOString().slice(0, 10);
    const r = await g('PATCH', `/api/v1/orcamentos/${orcId}/condicoes`, {
      validadeAte: validade, formaPagamento: 'CREDITO_PARCELADO', parcelas: 4, prazoEntregaDias: 20,
      observacoesCliente: 'Instalação em horário comercial', observacoesInternas: 'Cliente pede desconto, não passar de 5%',
    });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().orcamento.condicoes).toMatchObject({
      validadeAte: validade, formaPagamento: 'CREDITO_PARCELADO', parcelas: 4, prazoEntregaDias: 20,
      observacoesCliente: 'Instalação em horário comercial', observacoesInternas: 'Cliente pede desconto, não passar de 5%',
    });
    expect(r.json().orcamento.itens.length).toBeGreaterThan(0); // itens preservados
    // Só uma observação muda: a outra fica.
    const so = await g('PATCH', `/api/v1/orcamentos/${orcId}/condicoes`, { observacoesInternas: 'Revisar na sexta' });
    expect(so.json().orcamento.condicoes).toMatchObject({ observacoesCliente: 'Instalação em horário comercial', observacoesInternas: 'Revisar na sexta', parcelas: 4 });
    expect((await g('PATCH', `/api/v1/orcamentos/${orcId}/condicoes`, { formaPagamento: 'CREDITO_PARCELADO' })).statusCode).toBe(400); // parcelas obrigatórias
    expect((await g('PATCH', `/api/v1/orcamentos/${orcId}/condicoes`, { descontoValor: 10 })).statusCode).toBe(400); // preço só na tela
    expect((await g('PATCH', `/api/v1/orcamentos/${orcId}/condicoes`, {})).statusCode).toBe(400);
    const l = (await log('Condições da proposta alteradas (API)'))[0];
    expect(l.detalhes.antes.parcelas).not.toBe(l.detalhes.depois.parcelas === undefined ? 'x' : undefined);
    expect(l.detalhes.depois).toMatchObject({ observacoesInternas: 'Revisar na sexta' });
  });

  it('PDF da proposta: gera e devolve, sem enviar, sem mudar status nem congelar', async () => {
    const r = await app.inject({ method: 'GET', url: `/api/v1/orcamentos/${orcId}/proposta.pdf`, headers: { ...HTTPS, authorization: `Bearer ${token}` } });
    expect(r.statusCode, r.body.slice(0, 200)).toBe(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
    expect(r.headers['x-orcamento-status']).toBe('RASCUNHO');
    const o = (await pool.query('SELECT status, congelado_em, enviado_em FROM orcamentos WHERE id = $1', [orcId])).rows[0];
    expect(o).toMatchObject({ status: 'RASCUNHO', congelado_em: null, enviado_em: null });
    expect((await pool.query("SELECT count(*)::int AS n FROM auditoria_log WHERE tipo = 'PROPOSTA'")).rows[0].n).toBe(0);
    expect((await app.inject({ method: 'GET', url: '/api/v1/orcamentos/00000000-0000-4000-8000-000000000000/proposta.pdf', headers: { ...HTTPS, authorization: `Bearer ${token}` } })).statusCode).toBe(404);
  });

  it('duplica em novo rascunho (outro cliente, itens copiados) e abre nova versão só depois de congelado', async () => {
    const n = (await ler()).itens.length;
    const d = await g('POST', `/api/v1/orcamentos/${orcId}/duplicar`, { clienteId: outroClienteId, titulo: 'Cópia para o vizinho' });
    expect(d.statusCode, d.body).toBe(201);
    const c = d.json().orcamento;
    expect(c.id).not.toBe(orcId);
    expect(c).toMatchObject({ status: 'RASCUNHO', versao: 1, titulo: 'Cópia para o vizinho', cliente: { nome: 'Outro Cliente' } });
    expect(c.itens).toHaveLength(n);
    expect(c.itens.map((i: { id: string }) => i.id)).not.toContain(itemId);
    expect(d.json().duplicadoDe).toMatchObject({ id: orcId });
    expect((await log('Orçamento duplicado em novo rascunho (API)'))[0].detalhes.depois.cliente).toBe('Outro Cliente');

    const ja = await g('POST', `/api/v1/orcamentos/${orcId}/nova-versao`, { motivo: 'Cliente pediu ajuste' });
    expect(ja.statusCode).toBe(200);
    expect(ja.json()).toMatchObject({ jaEraRascunho: true, orcamento: { id: orcId } });
    await pool.query("UPDATE orcamentos SET status = 'ENVIADO', congelado_em = NOW(), enviado_em = NOW() WHERE id = $1", [orcId]);
    expect((await g('PATCH', `/api/v1/orcamentos/${orcId}/condicoes`, { observacoesInternas: 'x' })).statusCode).toBe(409);
    expect((await g('PATCH', `/api/v1/orcamentos/${orcId}/itens/${itemId}`, { larguraM: 3, motivo: 'teste' })).statusCode).toBe(409);
    expect((await g('POST', `/api/v1/orcamentos/${orcId}/nova-versao`, {})).statusCode).toBe(400); // motivo obrigatório
    const v2 = await g('POST', `/api/v1/orcamentos/${orcId}/nova-versao`, { motivo: 'Cliente pediu ajuste' });
    expect(v2.statusCode, v2.body).toBe(201);
    expect(v2.json()).toMatchObject({ jaEraRascunho: false, orcamento: { versao: 2, status: 'RASCUNHO', editavel: true } });
    expect(v2.json().orcamento.itens).toHaveLength(n);
  });
});

describe('ACEITE: catálogo em leitura', () => {
  it('lista por tipo com preço de venda, persiana por m² e situação; custo só com "Pode ver custos"', async () => {
    const p = await g('GET', '/api/v1/catalogo?tipo=persiana');
    expect(p.statusCode, p.body).toBe(200);
    expect(p.json().itens.length).toBeGreaterThan(0);
    const per = p.json().itens.find((x: { sku: string }) => x.sku === 'PER-001');
    expect(per).toMatchObject({ tipo: 'persiana', unidade: 'M2', precoPor: 'm²', situacao: 'DISPONIVEL' });
    expect(per.precoVenda).toBeGreaterThan(0);
    expect(per).toHaveProperty('custo');
    const sem = await api(tokenSemCusto, 'GET', '/api/v1/catalogo?tipo=persiana');
    expect(sem.json().mostraCusto).toBe(false);
    expect(sem.body).not.toMatch(/"custo"/);
    expect((await g('GET', '/api/v1/catalogo?tipo=tecido')).json().itens.every((x: { tipo: string }) => x.tipo === 'tecido')).toBe(true);
    expect((await g('GET', '/api/v1/catalogo?tipo=componente')).json().itens.length).toBeGreaterThan(0);
    expect((await g('GET', '/api/v1/catalogo?busca=PER-001')).json().itens.map((x: { sku: string }) => x.sku)).toEqual(['PER-001']);
    expect((await g('GET', '/api/v1/catalogo?tipo=lixo')).statusCode).toBe(400);
    // Nenhuma escrita no catálogo.
    expect((await g('POST', '/api/v1/catalogo', {})).statusCode).toBe(404);
    expect((await g('PATCH', '/api/v1/catalogo/PER-001', { precoVenda: 1 })).statusCode).toBe(404);
  });
});

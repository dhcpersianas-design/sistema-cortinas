import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';
import { ErroXml, lerNotaXml } from '../src/notas-fiscais/leitor-xml.js';

/** Importação de nota fiscal (XML) para consulta (16/12/2026). Dados fictícios. */
const CHAVE = '41261299999999000199550010000001231000001230';
const XML_NFE = `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe versao="4.00" Id="NFe${CHAVE}">
<ide><nNF>123</nNF><serie>1</serie><dhEmi>2026-12-10T10:00:00-03:00</dhEmi></ide>
<emit><CNPJ>99999999000199</CNPJ><xNome>Empresa Teste &amp; Cia</xNome></emit>
<dest><CPF>12345678909</CPF><xNome>Cliente Teste</xNome></dest>
<total><ICMSTot><vNF>1500.50</vNF></ICMSTot></total></infNFe></NFe></nfeProc>`;
const CHAVE_S = '1'.repeat(50);
const XML_NFSE = `<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${CHAVE_S}"><nNFSe>77</nNFSe><dhProc>2026-12-11T09:00:00-03:00</dhProc>
<emit><CNPJ>99999999000199</CNPJ><xNome>Empresa Teste</xNome></emit><valores><vLiq>300.00</vLiq></valores>
<DPS><infDPS><serie>900</serie><toma><CNPJ>11222333000181</CNPJ><xNome>Tomador Teste</xNome></toma></infDPS></DPS></infNFSe></NFSe>`;

describe('leitor de XML', () => {
  it('lê NF-e e NFS-e nacional', () => {
    const a = lerNotaXml(XML_NFE);
    expect(a).toMatchObject({ tipo: 'NFE', chave: CHAVE, numero: '123', serie: '1', emissao: '2026-12-10', emitenteNome: 'Empresa Teste & Cia', destinatarioDoc: '12345678909', valorTotal: '1500.50' });
    const b = lerNotaXml(XML_NFSE);
    expect(b).toMatchObject({ tipo: 'NFSE', chave: CHAVE_S, numero: '77', serie: '900', destinatarioDoc: '11222333000181', valorTotal: '300.00' });
  });
  it('recusa arquivo inválido, vazio e com DOCTYPE', () => {
    for (const x of ['', 'texto', '<a>1</a>', '<!DOCTYPE x [<!ENTITY a "b">]><a/>']) expect(() => lerNotaXml(x)).toThrow(ErroXml);
  });
});

let pool: pg.Pool;
let app: FastifyInstance;
const c: Record<string, string> = {};
let lojaB = '';
const req = (k: string, method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: c[k]! }, ...(payload ? { payload } : {}) });

beforeAll(async () => {
  pool = await bancoLimpo();
  lojaB = (await pool.query("INSERT INTO lojas (nome, codigo_numeracao) VALUES ('Empresa B', '000086') RETURNING id")).rows[0].id as string;
  await criarUsuario(pool, { email: 'adm@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'at@loja.com', perfil: 'ATENDENTE' });
  await criarUsuario(pool, { email: 'admb@loja.com', perfil: 'ADMIN', lojaId: lojaB });
  app = await appTeste();
  for (const k of ['adm', 'at', 'admB']) c[k] = await entrar(app, `${k.toLowerCase()}@loja.com`);
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('API de notas importadas', () => {
  let id = '';
  it('lê sem gravar, importa e lista', async () => {
    const l = await req('adm', 'POST', '/api/notas-fiscais/ler', { xml: XML_NFE });
    expect(l.statusCode).toBe(200);
    expect(l.json().duplicada).toBeNull();
    const r = await req('adm', 'POST', '/api/notas-fiscais', { xml: XML_NFE });
    expect(r.statusCode).toBe(201);
    id = r.json().nota.id;
    const lista = await req('adm', 'GET', '/api/notas-fiscais?q=123');
    expect(lista.json().notas).toHaveLength(1);
    expect((await req('adm', 'GET', `/api/notas-fiscais?q=${CHAVE}`)).json().notas).toHaveLength(1);
    expect((await req('adm', 'GET', '/api/notas-fiscais?de=2026-12-11')).json().notas).toHaveLength(0);
    const x = await req('adm', 'GET', `/api/notas-fiscais/${id}/xml`);
    expect(x.statusCode).toBe(200);
    expect(x.body).toBe(XML_NFE);
  });
  it('avisa duplicidade e mostra o vínculo existente', async () => {
    const r = await req('adm', 'POST', '/api/notas-fiscais', { xml: XML_NFE });
    expect(r.statusCode).toBe(409);
    expect(r.json().duplicada.numero).toBe('123');
    expect((await req('adm', 'POST', '/api/notas-fiscais/ler', { xml: XML_NFE })).json().duplicada.id).toBe(id);
  });
  it('rejeita XML inválido e vínculo com pedido inexistente', async () => {
    expect((await req('adm', 'POST', '/api/notas-fiscais', { xml: '<nada>conteudo longo suficiente</nada>' })).statusCode).toBe(400);
    expect((await req('adm', 'POST', '/api/notas-fiscais/ler', { xml: XML_NFSE, pedidoId: randomUUID() })).statusCode).toBe(200);
    expect((await req('adm', 'POST', '/api/notas-fiscais', { xml: XML_NFSE, pedidoId: randomUUID() })).statusCode).toBe(404);
  });
  it('atendente não acessa; outra empresa não vê nem baixa', async () => {
    expect((await req('at', 'GET', '/api/notas-fiscais')).statusCode).toBe(403);
    expect((await req('admB', 'GET', '/api/notas-fiscais')).json().notas).toHaveLength(0);
    expect((await req('admB', 'GET', `/api/notas-fiscais/${id}`)).statusCode).toBe(404);
    expect((await req('admB', 'GET', `/api/notas-fiscais/${id}/xml`)).statusCode).toBe(404);
    expect((await req('admB', 'POST', '/api/notas-fiscais', { xml: XML_NFE })).statusCode).toBe(201); // mesma chave em outra empresa vale
  });
  it('exclui só com confirmação', async () => {
    expect((await req('adm', 'POST', `/api/notas-fiscais/${id}/excluir`, {})).statusCode).toBe(400);
    expect((await req('adm', 'POST', `/api/notas-fiscais/${id}/excluir`, { confirmar: true })).statusCode).toBe(200);
    expect((await req('adm', 'GET', `/api/notas-fiscais/${id}`)).statusCode).toBe(404);
    const log = await pool.query("SELECT 1 FROM auditoria_log WHERE acao LIKE 'Nota fiscal importada%'");
    expect(log.rowCount).toBeGreaterThan(0);
  });
});

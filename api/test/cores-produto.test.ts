import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';
import { escreverXlsx } from '../src/planilhas/xlsx.js';

/** Cores do produto com alerta por cor e cor obrigatória no orçamento (Gabriel, 01/12/2026). */

let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, ana: string, cliente: string;

const req = (cookie: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const produto = async (sku: string) => (await pool.query('SELECT * FROM produtos WHERE sku = $1', [sku])).rows[0];
const persiana = (cor?: string) => ({
  sku: 'PER-001', medida: { tipo: 'PRODUCAO', largura: '1.40', altura: '1.00' },
  acionamento: 'MANUAL', ladoComando: 'DIREITO', sentidoEnrolamento: 'NORMAL',
  ...(cor ? { cores: { 'PER-001': cor } } : {}),
});
async function orcamento(cor?: string) {
  const id = randomUUID();
  const r = await req(ana, 'PUT', `/api/orcamentos/${id}`, {
    clienteId: cliente, titulo: 'Cores', itens: [{ id: randomUUID(), ambiente: 'Quarto', tipo: 'PERSIANA', entrada: persiana(cor), ajustes: [] }],
  });
  expect(r.statusCode, r.body).toBe(200);
  return r.json().orcamento as { id: string; itens: { descricaoComercial: string; alertas: { codigo: string }[] }[] };
}
const enviar = (cookie: string, id: string) => req(cookie, 'POST', `/api/orcamentos/${id}/status`, { status: 'ENVIADO' });

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'ana@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  ana = await entrar(app, 'ana@loja.com');
  cliente = (await req(ana, 'POST', '/api/clientes', { nomeCompleto: 'Maria Cores', telefoneWhatsapp: '11 98765-1111' })).json().cliente.id;
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('cores no cadastro do produto', () => {
  it('lista separada por ; vira as cores do mesmo SKU, com alerta por cor', async () => {
    const id = (await produto('PER-001')).id;
    const r = await req(admin, 'PATCH', `/api/catalogo/produtos/${id}`, {
      corColecao: 'BRANCO;BEGE;PALHA;ROSA', alertasCores: { PALHA: 'EM_FALTA', ROSA: 'FORA_DE_LINHA' },
    });
    expect(r.statusCode, r.body).toBe(200);
    const p = await produto('PER-001');
    expect(p.cor_colecao).toBe('BRANCO;BEGE;PALHA;ROSA');
    expect(p.metadata_tecnica.cores).toEqual([
      { nome: 'BRANCO', alerta: 'DISPONIVEL' }, { nome: 'BEGE', alerta: 'DISPONIVEL' },
      { nome: 'PALHA', alerta: 'EM_FALTA' }, { nome: 'ROSA', alerta: 'FORA_DE_LINHA' },
    ]);
    // Continua UM produto: nenhum SKU novo.
    expect((await pool.query("SELECT COUNT(*)::int AS n FROM produtos WHERE sku LIKE 'PER-001%'")).rows[0].n).toBe(1);
  });

  it('salvar a tela de novo (metadata sem as cores) mantém os alertas e o resto dos dados técnicos', async () => {
    const p0 = await produto('PER-001');
    const { cores: _c, ...semCores } = p0.metadata_tecnica;
    const r = await req(admin, 'PATCH', `/api/catalogo/produtos/${p0.id}`, { metadataTecnica: semCores, corColecao: 'BRANCO;BEGE;PALHA;ROSA;AREIA' });
    expect(r.statusCode, r.body).toBe(200);
    const p = await produto('PER-001');
    expect(p.metadata_tecnica.larg_max).toBe(p0.metadata_tecnica.larg_max);
    expect(p.metadata_tecnica.cores.map((c: { alerta: string }) => c.alerta)).toEqual(['DISPONIVEL', 'DISPONIVEL', 'EM_FALTA', 'FORA_DE_LINHA', 'DISPONIVEL']);
  });

  it('texto sem separador continua como antes; coleção grande passa de 80 caracteres', async () => {
    const id = (await produto('PER-002')).id;
    expect((await req(admin, 'PATCH', `/api/catalogo/produtos/${id}`, { corColecao: 'Coleção Basic' })).statusCode).toBe(200);
    expect((await produto('PER-002')).metadata_tecnica.cores).toBeUndefined();
    const grande = Array.from({ length: 40 }, (_, n) => `COR ${n + 1}`).join('; ');
    expect(grande.length).toBeGreaterThan(80);
    expect((await req(admin, 'PATCH', `/api/catalogo/produtos/${id}`, { corColecao: grande })).statusCode).toBe(200);
    expect((await produto('PER-002')).metadata_tecnica.cores).toHaveLength(40);
    // Volta ao texto livre: a lista some.
    expect((await req(admin, 'PATCH', `/api/catalogo/produtos/${id}`, { corColecao: null })).statusCode).toBe(200);
    expect((await produto('PER-002')).metadata_tecnica.cores).toBeUndefined();
  });

  it('busca do catálogo acha pela cor', async () => {
    const r = await req(ana, 'GET', '/api/catalogo/produtos?q=palha');
    expect(r.json().produtos.map((p: { sku: string }) => p.sku)).toContain('PER-001');
  });

  it('alerta de cor inválido é recusado', async () => {
    const id = (await produto('PER-001')).id;
    expect((await req(admin, 'PATCH', `/api/catalogo/produtos/${id}`, { alertasCores: { BRANCO: 'QUALQUER' } })).statusCode).toBe(400);
  });
});

describe('cor no orçamento', () => {
  it('sem cor: salva, mas avisa e não deixa enviar', async () => {
    const o = await orcamento();
    expect(o.itens[0]!.alertas.map((a) => a.codigo)).toContain('COR_NAO_ESCOLHIDA');
    const r = await enviar(ana, o.id);
    expect(r.statusCode).toBe(409);
    expect(r.json().erro).toContain('Escolha a cor');
  });

  it('cor disponível: vai na proposta e no componente (compra/produção); envia', async () => {
    const o = await orcamento('branco');
    expect(o.itens[0]!.descricaoComercial).toContain('na cor BRANCO');
    expect(o.itens[0]!.alertas.some((a) => a.codigo.startsWith('COR_'))).toBe(false);
    const comp = (await pool.query(`SELECT oc.descricao_snapshot AS d FROM orcamento_componentes oc JOIN orcamento_itens_compostos i ON i.id = oc.item_composto_id
      WHERE i.orcamento_id = $1 AND oc.sku_snapshot = 'PER-001'`, [o.id])).rows[0];
    expect(comp.d).toContain('Cor: BRANCO');
    expect((await enviar(ana, o.id)).statusCode).toBe(200);
  });

  it('em falta só avisa; fora de linha não envia nem pelo administrador', async () => {
    const falta = await orcamento('PALHA');
    expect(falta.itens[0]!.alertas.map((a) => a.codigo)).toContain('COR_EM_FALTA');
    expect((await enviar(ana, falta.id)).statusCode).toBe(200);
    const fora = await orcamento('ROSA');
    const r = await enviar(admin, fora.id);
    expect(r.statusCode).toBe(409);
    expect(r.json().erro).toContain('saiu de linha');
  });

  it('cor que sai de linha depois de salvo o orçamento: a trava vale na hora de enviar', async () => {
    const o = await orcamento('BEGE');
    const id = (await produto('PER-001')).id;
    expect((await req(admin, 'PATCH', `/api/catalogo/produtos/${id}`, { alertasCores: { BEGE: 'FORA_DE_LINHA' } })).statusCode).toBe(200);
    expect((await enviar(ana, o.id)).statusCode).toBe(409);
  });
});

describe('cores pela planilha', () => {
  it('coluna Cor/Coleção com lista vira as cores e mantém o alerta das que já existiam', async () => {
    const buf = escreverXlsx([{ nome: 'Produtos', linhas: [['SKU', 'Cor/Coleção', 'Status'], ['PER-001', 'BRANCO; BEGE; PALHA; ROSA; AREIA; CINZA', 'Disponível']] }]);
    const r = await req(admin, 'POST', '/api/catalogo/importacao/aplicar', { arquivo: 'cores.xlsx', conteudo: buf.toString('base64') });
    expect(r.statusCode, r.body).toBe(201);
    const cores = (await produto('PER-001')).metadata_tecnica.cores as { nome: string; alerta: string }[];
    expect(cores.map((c) => c.nome)).toEqual(['BRANCO', 'BEGE', 'PALHA', 'ROSA', 'AREIA', 'CINZA']);
    expect(cores.find((c) => c.nome === 'PALHA')!.alerta).toBe('EM_FALTA');
    expect(cores.find((c) => c.nome === 'CINZA')!.alerta).toBe('DISPONIVEL');
  });
});

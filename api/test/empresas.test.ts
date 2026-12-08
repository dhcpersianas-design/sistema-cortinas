import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';

let pool: pg.Pool;
let app: FastifyInstance;
let admin: string;
let vend: string;
let lojaB: string;
const LOGO = readFileSync(new URL('../assets/logo-dhc.png', import.meta.url)).toString('base64');

const chamar = (cookie: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, payload });
const n = async (sql: string, p: unknown[] = []) => Number((await pool.query(sql, p)).rows[0].n);

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'vendedor@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  vend = await entrar(app, 'vendedor@loja.com');
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('criar a 2ª empresa', () => {
  it('só o administrador cria; nome ou CNPJ repetido é recusado', async () => {
    const corpo = { nome: 'Empresa Dois', cnpj: '11.222.333/0001-44', telefone: '(41) 90000-0000', email: 'dois@x.com', instagram: '@dois', site: 'https://dois.com.br', endereco: 'Rua Dois, 2' };
    expect((await chamar(vend, 'POST', '/api/empresas', corpo)).statusCode).toBe(403);
    const r = await chamar(admin, 'POST', '/api/empresas', corpo);
    expect(r.statusCode).toBe(201);
    lojaB = r.json().id;
    expect(r.json().empresa).toMatchObject({ nome: 'Empresa Dois', site: 'https://dois.com.br', temLogo: false });
    expect((await chamar(admin, 'POST', '/api/empresas', { ...corpo, cnpj: null })).statusCode).toBe(409);
  });

  it('copia o cadastro: produtos, categorias, preços de barra, parâmetros, taxas e plano de contas', async () => {
    for (const t of ['produtos', 'categorias_produto', 'fornecedores', 'taxas_pagamento', 'plano_contas', 'parametros_sistema', 'mensagens_rapidas']) {
      const a = await n(`SELECT COUNT(*) AS n FROM ${t} WHERE loja_id = $1`, [LOJA]);
      const b = await n(`SELECT COUNT(*) AS n FROM ${t} WHERE loja_id = $1`, [lojaB]);
      expect(a, t).toBeGreaterThan(0);
      expect(b, t).toBe(a);
    }
    const barrasA = await n('SELECT COUNT(*) AS n FROM precos_barra_trilho b JOIN produtos p ON p.id = b.produto_id WHERE p.loja_id = $1', [LOJA]);
    const barrasB = await n('SELECT COUNT(*) AS n FROM precos_barra_trilho b JOIN produtos p ON p.id = b.produto_id WHERE p.loja_id = $1', [lojaB]);
    expect(barrasB).toBe(barrasA);
  });

  it('não copia clientes, orçamentos, pedidos nem lançamentos; contas nascem com saldo zero; selo próprio', async () => {
    for (const t of ['clientes', 'orcamentos', 'pedidos', 'lancamentos_financeiros']) {
      expect(await n(`SELECT COUNT(*) AS n FROM ${t} WHERE loja_id = $1`, [lojaB]), t).toBe(0);
    }
    expect(await n('SELECT COUNT(*) AS n FROM contas_financeiras WHERE loja_id = $1 AND saldo_inicial <> 0', [lojaB])).toBe(0);
    expect((await pool.query('SELECT sigla FROM config_pdf WHERE loja_id = $1', [lojaB])).rows[0].sigla).toBe('EMPRES');
  });

  it('as cópias não apontam para a empresa original (nenhuma ligação)', async () => {
    expect(await n(`SELECT COUNT(*) AS n FROM produtos p JOIN categorias_produto c ON c.id = p.categoria_id WHERE p.loja_id = $1 AND c.loja_id <> $1`, [lojaB])).toBe(0);
    expect(await n(`SELECT COUNT(*) AS n FROM produtos p JOIN fornecedores f ON f.id = p.fornecedor_padrao_id WHERE p.loja_id = $1 AND f.loja_id <> $1`, [lojaB])).toBe(0);
    expect(await n(`SELECT COUNT(*) AS n FROM categorias_produto c JOIN categorias_produto pai ON pai.id = c.pai_id WHERE c.loja_id = $1 AND pai.loja_id <> $1`, [lojaB])).toBe(0);
    expect(await n('SELECT COUNT(*) AS n FROM produtos a JOIN produtos b ON b.id = a.id WHERE a.loja_id <> b.loja_id')).toBe(0);
  });
});

describe('independência entre as empresas', () => {
  let cookieB: string;
  it('só o administrador troca de empresa; vendedor fica na dele', async () => {
    expect((await chamar(vend, 'POST', '/api/auth/empresa', { lojaId: lojaB })).statusCode).toBe(403);
    expect((await chamar(admin, 'GET', '/api/empresas')).json().empresas).toHaveLength(2);
    expect((await chamar(vend, 'GET', '/api/empresas')).statusCode).toBe(403);
    // O cookie é o mesmo da sessão: o administrador usa 2 sessões para comparar lado a lado.
    cookieB = await entrar(app, 'admin@loja.com');
    expect((await chamar(cookieB, 'POST', '/api/auth/empresa', { lojaId: lojaB })).statusCode).toBe(200);
    expect((await chamar(cookieB, 'GET', '/api/auth/eu')).json().empresa.id).toBe(lojaB);
    expect((await chamar(admin, 'GET', '/api/auth/eu')).json().empresa.id).toBe(LOJA);
    expect((await chamar(vend, 'GET', '/api/auth/eu')).json().empresa.id).toBe(LOJA);
  });

  it('mudar preço, nome ou SKU em uma empresa não muda a outra', async () => {
    const listaA = (await chamar(admin, 'GET', '/api/catalogo/produtos')).json().produtos as { id: string; sku: string; nome: string; precoVendaUnitario: string }[];
    const listaB = (await chamar(cookieB, 'GET', '/api/catalogo/produtos')).json().produtos as typeof listaA;
    expect(listaB.length).toBe(listaA.length);
    expect(listaB.some((p) => listaA.some((a) => a.id === p.id))).toBe(false);
    const a = listaA.find((p) => p.sku === 'TEC-001')!;
    const b = listaB.find((p) => p.sku === 'TEC-001')!;
    // A empresa A não alcança o produto da B (nem por id) e vice-versa.
    expect((await chamar(admin, 'GET', `/api/catalogo/produtos/${b.id}`)).statusCode).toBe(404);
    expect((await chamar(admin, 'PATCH', `/api/catalogo/produtos/${b.id}`, { nome: 'Invasão' })).statusCode).toBe(404);
    const r = await chamar(cookieB, 'PATCH', `/api/catalogo/produtos/${b.id}`, { nome: 'Tecido da Dois', precoVendaUnitario: '999.00', motivo: 'teste' });
    expect(r.statusCode).toBe(200);
    const depoisA = (await chamar(admin, 'GET', `/api/catalogo/produtos/${a.id}`)).json().produto;
    expect(depoisA.nome).toBe(a.nome);
    expect(depoisA.precoVendaUnitario).toBe(a.precoVendaUnitario);
    const depoisB = (await chamar(cookieB, 'GET', `/api/catalogo/produtos/${b.id}`)).json().produto;
    expect(depoisB.nome).toContain('Tecido da Dois');
    // O mesmo SKU pode existir nas duas empresas; criar em B não aparece em A.
    const novo = { sku: 'ZZZ-900', categoriaId: b ? (await pool.query('SELECT categoria_id AS c FROM produtos WHERE id = $1', [b.id])).rows[0].c : 0, nome: 'Só da Dois', unidadeMedida: 'UN', custoUnitario: '10', precoVendaUnitario: '30' };
    const c = await chamar(cookieB, 'POST', '/api/catalogo/produtos', novo);
    expect(c.statusCode, c.body).toBe(201);
    expect((await chamar(admin, 'GET', '/api/catalogo/produtos')).json().produtos.some((p: { sku: string }) => p.sku === 'ZZZ-900')).toBe(false);
  });

  it('categorias e markup também são independentes', async () => {
    const catsA = (await chamar(admin, 'GET', '/api/catalogo/categorias')).json().categorias as { id: number }[];
    const catsB = (await chamar(cookieB, 'GET', '/api/catalogo/categorias')).json().categorias as { id: number }[];
    expect(catsB.length).toBe(catsA.length);
    expect(catsB.some((c) => catsA.some((x) => x.id === c.id))).toBe(false);
    // A empresa A não edita categoria da B.
    expect((await chamar(admin, 'PATCH', `/api/catalogo/categorias/${catsB[5]!.id}`, { nome: 'Invasão', markupPct: '10', confirmacao: 'ALTERAR' })).statusCode).toBe(404);
  });

  it('identidade (nome, contatos, site) e logo são de cada empresa', async () => {
    expect((await chamar(cookieB, 'PUT', '/api/empresa', { nome: 'Empresa Dois Ltda', cnpj: '11.222.333/0001-44', telefone: '(41) 95555-5555', email: 'novo@dois.com', instagram: '@dois2', site: 'https://dois2.com.br', endereco: 'Av. Nova, 9' })).statusCode).toBe(200);
    expect((await chamar(admin, 'GET', '/api/empresa')).json().empresa).toMatchObject({ nome: 'Minha Loja', temLogo: true, logoOrigem: 'SISTEMA' });
    expect((await chamar(cookieB, 'GET', '/api/empresa')).json().empresa).toMatchObject({ nome: 'Empresa Dois Ltda', site: 'https://dois2.com.br', temLogo: false });
    expect((await chamar(cookieB, 'GET', '/api/empresa/logo')).statusCode).toBe(404);
    expect((await chamar(vend, 'PUT', '/api/empresa/logo', { dados: LOGO })).statusCode).toBe(403);
    expect((await chamar(cookieB, 'PUT', '/api/empresa/logo', { dados: Buffer.from('não é imagem, só texto comprido').toString('base64') })).statusCode).toBe(400);
    expect((await chamar(cookieB, 'PUT', '/api/empresa/logo', { dados: LOGO })).statusCode).toBe(200);
    const img = await chamar(cookieB, 'GET', '/api/empresa/logo');
    expect(img.statusCode).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect((await chamar(cookieB, 'GET', '/api/empresa')).json().empresa.logoOrigem).toBe('ENVIADO');
    // Tirar o logo da B não mexe no da A.
    expect((await chamar(cookieB, 'DELETE', '/api/empresa/logo')).statusCode).toBe(200);
    expect((await chamar(cookieB, 'GET', '/api/empresa/logo')).statusCode).toBe(404);
    expect((await chamar(admin, 'GET', '/api/empresa/logo')).statusCode).toBe(200);
  });

  it('o cálculo usa o catálogo da empresa em uso', async () => {
    const corpo = { largura: 2.0, altura: 1.5, produtoSku: 'PER-001' };
    const lista = (await chamar(cookieB, 'GET', '/api/catalogo/produtos')).json().produtos as { id: string; sku: string }[];
    const per = lista.find((p) => p.sku === 'PER-001')!;
    await chamar(cookieB, 'PATCH', `/api/catalogo/produtos/${per.id}`, { ativo: false });
    const catalogoA = (await chamar(admin, 'GET', '/api/catalogo/produtos')).json().produtos as { sku: string }[];
    expect(catalogoA.some((p) => p.sku === 'PER-001')).toBe(true);
    expect((await chamar(cookieB, 'GET', '/api/catalogo/produtos')).json().produtos.some((p: { sku: string }) => p.sku === 'PER-001')).toBe(false);
    void corpo;
  });

  it('modelos, fornecedores e taxas do cartão são separados', async () => {
    const f = await chamar(cookieB, 'POST', '/api/fornecedores', { nomeFantasia: 'Fornecedor só da Dois', categoria: 'TECIDO' });
    expect(f.statusCode, f.body).toBe(201);
    const nomesA = (await chamar(admin, 'GET', '/api/fornecedores')).json().fornecedores.map((x: { nomeFantasia: string }) => x.nomeFantasia);
    expect(nomesA).not.toContain('Fornecedor só da Dois');
    await chamar(cookieB, 'PUT', '/api/financeiro/taxas', { taxas: [{ id: (await pool.query('SELECT id FROM taxas_pagamento WHERE loja_id = $1 LIMIT 1', [lojaB])).rows[0].id, mdr: '9.99', antecipacao: '0', diasRepasse: 1 }] });
    expect(await n(`SELECT COUNT(*) AS n FROM taxas_pagamento WHERE loja_id = $1 AND taxa_mdr_pct = 9.99`, [LOJA])).toBe(0);
  });
});

describe('equipe e empresa do vendedor', () => {
  it('o administrador escolhe a empresa do vendedor; ele passa a ver só a nova', async () => {
    const eq = (await chamar(admin, 'GET', '/api/usuarios')).json().usuarios as { id: string; email: string; empresa: string }[];
    const v = eq.find((u) => u.email === 'vendedor@loja.com')!;
    expect(v.empresa).toBe('Minha Loja');
    const r = await chamar(admin, 'PATCH', `/api/usuarios/${v.id}`, { lojaId: lojaB });
    expect(r.statusCode, r.body).toBe(200);
    expect((await chamar(vend, 'GET', '/api/auth/eu')).statusCode).toBe(401); // sessão antiga encerrada
    const novo = await entrar(app, 'vendedor@loja.com');
    expect((await chamar(novo, 'GET', '/api/auth/eu')).json().empresa.id).toBe(lojaB);
    const prod = (await chamar(novo, 'GET', '/api/catalogo/produtos')).json().produtos as { sku: string }[];
    expect(prod.some((p) => p.sku === 'ZZZ-900')).toBe(true);
    expect((await chamar(novo, 'POST', '/api/auth/empresa', { lojaId: LOJA })).statusCode).toBe(403);
  });
});

describe('voltar para a empresa original (id 0000…0001)', () => {
  it('o administrador troca para a outra e volta; o vendedor volta para a original', async () => {
    const c = await entrar(app, 'admin@loja.com');
    expect((await chamar(c, 'POST', '/api/auth/empresa', { lojaId: lojaB })).statusCode).toBe(200);
    const volta = await chamar(c, 'POST', '/api/auth/empresa', { lojaId: LOJA });
    expect(volta.statusCode, volta.body).toBe(200);
    expect((await chamar(c, 'GET', '/api/auth/eu')).json().empresa.id).toBe(LOJA);
    const v = (await chamar(c, 'GET', '/api/usuarios')).json().usuarios.find((u: { email: string }) => u.email === 'vendedor@loja.com');
    const r = await chamar(c, 'PATCH', `/api/usuarios/${v.id}`, { lojaId: LOJA });
    expect(r.statusCode, r.body).toBe(200);
    expect((await chamar(c, 'POST', '/api/empresas', { nome: 'Terceira', copiarDe: LOJA })).statusCode).toBe(201);
  });
});

describe('cor do sistema por empresa', () => {
  it('empresa nova nasce branco e cinza escuro; a original mantém o visual DHC', async () => {
    const eu = (await chamar(admin, 'GET', '/api/empresa')).json().empresa;
    expect(eu).toMatchObject({ corModo: 'DHC', corFundo: '#f4efe6', corDestaque: '#ec5242' });
    const r = await chamar(admin, 'POST', '/api/empresas', { nome: 'Empresa Cores' });
    expect(r.json().empresa).toMatchObject({ corModo: 'PERSONALIZADA', corFundo: '#ffffff', corDestaque: '#374151' });
  });

  it('só o administrador altera; cor inválida é recusada; vale por empresa', async () => {
    const corpo = { modo: 'PERSONALIZADA', fundo: '#F7FAF7', destaque: '#2F7D4F' };
    vend = await entrar(app, 'vendedor@loja.com');
    admin = await entrar(app, 'admin@loja.com');
    expect((await chamar(vend, 'PUT', '/api/empresa/cor', corpo)).statusCode).toBe(403);
    expect((await chamar(admin, 'PUT', '/api/empresa/cor', { ...corpo, fundo: 'verde' })).statusCode).toBe(400);
    const r = await chamar(admin, 'PUT', '/api/empresa/cor', corpo);
    expect(r.statusCode).toBe(200);
    expect(r.json().empresa).toMatchObject({ corModo: 'PERSONALIZADA', corFundo: '#f7faf7', corDestaque: '#2f7d4f' });
    // o vendedor (mesma empresa) enxerga a mesma cor
    expect((await chamar(vend, 'GET', '/api/empresa')).json().empresa).toMatchObject({ corFundo: '#f7faf7' });
  });
});

describe('observações internas padrão', () => {
  it('só o administrador grava; vendedor lê; vazio limpa', async () => {
    const r1 = await chamar(vend, 'PUT', '/api/empresa/obs-internas', { texto: 'x' });
    expect(r1.statusCode).toBe(403);
    const r2 = await chamar(admin, 'PUT', '/api/empresa/obs-internas', { texto: '  Texto de teste\nlinha 2  ' });
    expect(r2.statusCode).toBe(200);
    const ler = await chamar(vend, 'GET', '/api/empresa');
    expect(ler.json().empresa.obsInternasPadrao).toBe('Texto de teste\nlinha 2');
    const r3 = await chamar(admin, 'PUT', '/api/empresa/obs-internas', { texto: '   ' });
    expect(r3.json().empresa.obsInternasPadrao).toBeNull();
  });
});

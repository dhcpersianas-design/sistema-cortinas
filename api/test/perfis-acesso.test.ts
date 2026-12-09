import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

/** Perfis de acesso (08/12/2026): usuários de teste, nunca dados reais. */
const MSG = 'Acesso não autorizado para o seu perfil';
let pool: pg.Pool;
let app: FastifyInstance;
const c: Record<string, string> = {};
let clienteId = '';
let orcId = '';
const ch = (k: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: c[k]! }, ...(payload ? { payload } : {}) });

const persiana = {
  sku: 'PER-001', medida: { tipo: 'PRODUCAO', largura: '1.40', altura: '1.00' },
  acionamento: 'MOTORIZADO', ladoComando: 'DIREITO', sentidoEnrolamento: 'NORMAL', possuiBando: true,
};

beforeAll(async () => {
  pool = await bancoLimpo();
  for (const [k, perfil] of [['adm', 'ADMIN'], ['ger', 'GERENTE'], ['ven', 'VENDEDOR'], ['fin', 'FINANCEIRO'], ['aux', 'AUXILIAR'], ['age', 'AGENDA']] as const) {
    await criarUsuario(pool, { email: `${k}@loja.com`, perfil });
  }
  app = await appTeste();
  for (const k of ['adm', 'ger', 'ven', 'fin', 'aux', 'age']) c[k] = await entrar(app, `${k}@loja.com`);
  clienteId = (await ch('adm', 'POST', '/api/clientes', { nomeCompleto: 'Cliente Teste', telefoneWhatsapp: '11 98765-4321' })).json().cliente.id;
  // orçamento do auxiliar (rascunho)
  orcId = randomUUID();
  const r = await ch('aux', 'PUT', `/api/orcamentos/${orcId}`, { clienteId, titulo: 'Teste', itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'PERSIANA', entrada: persiana, ajustes: [] }] });
  expect(r.statusCode, r.body).toBe(200);
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('perfis: cada um vê só o que é seu', () => {
  it('o /eu devolve as permissões de cada perfil', async () => {
    const p = async (k: string) => (await ch(k, 'GET', '/api/auth/eu')).json().usuario.permissoes as string[];
    expect(await p('ven')).not.toContain('financeiro.gerenciar');
    expect(await p('fin')).toContain('financeiro.gerenciar');
    expect(await p('fin')).not.toContain('orcamentos.proprios');
    expect(await p('ger')).toContain('relatorios.ver');
    expect(await p('ger')).toContain('usuarios.gerenciar');
    expect(await p('age')).toContain('instalacao.gerenciar');
    expect(await p('aux')).not.toContain('orcamentos.enviar');
  });

  it('Vendas não abre Financeiro, Relatórios, Compras, Equipe, Backups nem Fornecedores (rota direta)', async () => {
    for (const url of ['/api/financeiro/resumo', '/api/relatorios', '/api/compras', '/api/usuarios', '/api/admin/backups', '/api/config-pdf', '/api/fornecedores']) {
      const r = await ch('ven', 'GET', url);
      expect(r.statusCode, url).toBe(403);
      expect(r.json().erro).toBe(MSG);
    }
    expect((await ch('ven', 'GET', '/api/orcamentos')).statusCode).toBe(200);
    expect((await ch('ven', 'GET', '/api/pedidos')).statusCode).toBe(200);
    expect((await ch('ven', 'GET', '/api/clientes')).statusCode).toBe(200);
    expect((await ch('ven', 'GET', '/api/mensagens-rapidas')).statusCode).toBe(200);
  });

  it('Financeiro vê o financeiro, mas não cria usuário, produto nem orçamento', async () => {
    expect((await ch('fin', 'GET', '/api/financeiro/resumo')).statusCode).toBe(200);
    expect((await ch('fin', 'GET', '/api/relatorios')).statusCode).toBe(200);
    expect((await ch('fin', 'POST', '/api/usuarios', { nome: 'Novo Teste', email: 'n@x.com' })).statusCode).toBe(403);
    expect((await ch('fin', 'GET', '/api/usuarios')).statusCode).toBe(403);
    expect((await ch('fin', 'POST', '/api/catalogo/produtos', {})).statusCode).toBe(403);
    expect((await ch('fin', 'GET', '/api/orcamentos')).statusCode).toBe(403);
    expect((await ch('fin', 'GET', '/api/clientes')).statusCode).toBe(403);
  });

  it('Gerente Geral (decisão final 09/12/2026): faz tudo, só não envia pelo WhatsApp', async () => {
    for (const url of ['/api/financeiro/resumo', '/api/relatorios', '/api/compras', '/api/pedidos', '/api/orcamentos', '/api/clientes', '/api/agenda', '/api/fornecedores', '/api/catalogo/produtos', '/api/usuarios', '/api/admin/backups', '/api/config-pdf']) {
      expect((await ch('ger', 'GET', url)).statusCode, url).toBe(200);
    }
    const novo = await ch('ger', 'POST', '/api/clientes', { nomeCompleto: 'Cliente da Gerente', telefoneWhatsapp: '11 98765-0000' });
    expect(novo.statusCode, novo.body).toBe(201);
    const alt = await ch('ger', 'PUT', `/api/orcamentos/${orcId}`, { clienteId, titulo: 'Alterado pela Gerente', itens: [{ id: randomUUID(), ambiente: 'Quarto', tipo: 'PERSIANA', entrada: persiana, ajustes: [] }] });
    expect(alt.statusCode, alt.body).toBe(200);
    // preço e catálogo: não é mais bloqueado pelo perfil (o erro, se houver, é de validação, nunca 403)
    expect((await ch('ger', 'POST', '/api/catalogo/produtos', {})).statusCode).not.toBe(403);
    expect((await ch('ger', 'PUT', '/api/financeiro/taxas', { x: 1 })).statusCode).not.toBe(403);
    // única restrição: WhatsApp
    for (const url of [`/api/orcamentos/${orcId}/link-publico`, `/api/orcamentos/${orcId}/mensagem-whatsapp`]) {
      const r = await ch('ger', 'POST', url, {});
      expect(r.statusCode, url).toBe(403);
      expect(r.json().erro).toBe(MSG);
    }
    const p = (await ch('ger', 'GET', '/api/auth/eu')).json().usuario.permissoes as string[];
    expect(p).not.toContain('whatsapp.enviar');
    for (const x of ['precos.editar', 'usuarios.gerenciar', 'margem.liberar_vermelho', 'orcamentos.enviar', 'social.publicar', 'backups.gerenciar']) expect(p, x).toContain(x);
    // o Administrador continua podendo
    expect((await ch('adm', 'GET', '/api/auth/eu')).json().usuario.permissoes).toContain('whatsapp.enviar');
  });

  it('a conta do Presidente só ele mesmo altera: nem a Gerente desativa, exclui, rebaixa ou redefine a senha', async () => {
    const adm = (await ch('adm', 'GET', '/api/auth/eu')).json().usuario.id as string;
    for (const [m, url, corpo] of [['PATCH', `/api/usuarios/${adm}`, { ativo: false }], ['PATCH', `/api/usuarios/${adm}`, { perfil: 'MASTER_VENDAS' }], ['DELETE', `/api/usuarios/${adm}`, undefined], ['POST', `/api/usuarios/${adm}/redefinir-senha`, {}]] as const) {
      const r = await ch('ger', m, url, corpo as object | undefined);
      expect(r.statusCode, `${m} ${url}`).toBe(403);
    }
    expect((await ch('adm', 'PATCH', `/api/usuarios/${adm}`, { ativo: false })).statusCode).toBe(400);
  });

  it('só dois cargos: a Equipe recusa Gerente, Vendas, Financeiro, Auxiliar, Agenda e Social', async () => {
    for (const perfil of ['GERENTE', 'VENDEDOR', 'FINANCEIRO', 'AUXILIAR', 'AGENDA', 'SOCIAL']) {
      expect((await ch('adm', 'POST', '/api/usuarios', { nome: 'Cargo Velho', email: `${perfil.toLowerCase()}@velho.com`, perfil })).statusCode, perfil).toBe(400);
    }
    expect((await ch('adm', 'POST', '/api/usuarios', { nome: 'Funcionario Novo', email: 'gn@x.com' })).json().usuario.perfil).toBe('MASTER_VENDAS');
  });

  it('Auxiliar: salva rascunho, mas não envia, não aprova e não abre Financeiro', async () => {
    expect((await ch('aux', 'GET', `/api/orcamentos/${orcId}`)).statusCode).toBe(200);
    const env = await ch('aux', 'POST', `/api/orcamentos/${orcId}/status`, { status: 'ENVIADO' });
    expect(env.statusCode).toBe(403);
    expect((await ch('aux', 'POST', `/api/orcamentos/${orcId}/aprovar`, {})).statusCode).toBe(403);
    expect((await ch('aux', 'GET', '/api/financeiro/resumo')).statusCode).toBe(403);
    expect((await ch('aux', 'GET', '/api/pedidos')).statusCode).toBe(200);
    // o orçamento continua rascunho
    expect((await ch('adm', 'GET', `/api/orcamentos/${orcId}`)).json().orcamento.status).toBe('RASCUNHO');
  });

  it('Responsável pela Agenda: agenda e pedidos sim; financeiro, orçamentos e equipe não', async () => {
    expect((await ch('age', 'GET', '/api/agenda')).statusCode).toBe(200);
    expect((await ch('age', 'GET', '/api/pedidos')).statusCode).toBe(200);
    expect((await ch('age', 'GET', '/api/clientes')).statusCode).toBe(200);
    for (const url of ['/api/financeiro/resumo', '/api/orcamentos', '/api/usuarios', '/api/relatorios']) {
      expect((await ch('age', 'GET', url)).statusCode, url).toBe(403);
    }
  });

  it('só o Administrador cria usuário com perfil novo e ninguém vê senha', async () => {
    const r = await ch('adm', 'POST', '/api/usuarios', { nome: 'Perfil Novo', email: 'pn@x.com', perfil: 'MASTER_VENDAS' });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().usuario.perfil).toBe('MASTER_VENDAS');
    expect(JSON.stringify(r.json())).not.toMatch(/senha_?hash|scrypt/i);
    expect((await ch('adm', 'POST', '/api/usuarios', { nome: 'Perfil X', email: 'px@x.com', perfil: 'INVALIDO' })).statusCode).toBe(400);
  });
});

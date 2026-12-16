import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

let pool: pg.Pool;
let app: FastifyInstance;
let admin: string;
const chamar = (cookie: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, payload });

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'vendedor@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('equipe: login automático, senha padrão e exclusão', () => {
  it('login sem acento, repetido vira nome2@, senha @123 com troca obrigatória', async () => {
    const a = await chamar(admin, 'POST', '/api/usuarios', { nome: 'João D\'Ávila', email: 'joao1@x.com', cargo: 'Instalador' });
    expect(a.statusCode, a.body).toBe(201);
    expect(a.json().usuario.login).toBe('joaodavila@');
    const b = await chamar(admin, 'POST', '/api/usuarios', { nome: 'Joao Davila', email: 'joao2@x.com' });
    expect(b.json().usuario.login).toBe('joaodavila2@');
    const c = await entrar(app, 'joaodavila@', '@123');
    expect((await chamar(c, 'GET', '/api/auth/eu')).json().usuario.deveTrocarSenha).toBe(true);
    // aceita sem o "@" e em maiúsculas
    await entrar(app, 'JoaoDavila', '@123');
    // nova senha precisa ser forte (@123 não vale)
    expect((await chamar(c, 'POST', '/api/auth/trocar-senha', { senhaAtual: '@123', novaSenha: '@123' })).statusCode).toBe(400);
  });

  it('admin não vê senha; redefinir volta para @123 com troca obrigatória e derruba a sessão', async () => {
    const lista = (await chamar(admin, 'GET', '/api/usuarios')).json().usuarios;
    expect(JSON.stringify(lista)).not.toMatch(/senha_?hash|scrypt|"email"/i);
    const j = lista.find((u: { login: string }) => u.login === 'joaodavila@');
    const c = await entrar(app, 'joaodavila@', '@123');
    await chamar(c, 'POST', '/api/auth/trocar-senha', { senhaAtual: '@123', novaSenha: 'Forte1234' });
    const c2 = await entrar(app, 'joaodavila@', 'Forte1234');
    expect((await chamar(admin, 'POST', `/api/usuarios/${j.id}/redefinir-senha`)).statusCode).toBe(200);
    expect((await chamar(c2, 'GET', '/api/auth/eu')).statusCode).toBe(401);
    const c3 = await entrar(app, 'joaodavila@', '@123');
    expect((await chamar(c3, 'GET', '/api/auth/eu')).json().usuario.deveTrocarSenha).toBe(true);
  });

  it('só administrador gerencia; vendedor não exclui nem vê o log', async () => {
    const v = await entrar(app, 'vendedor@loja.com');
    expect((await chamar(v, 'GET', '/api/usuarios/acessos')).statusCode).toBe(403);
    expect((await chamar(v, 'DELETE', '/api/usuarios/00000000-0000-0000-0000-000000000009')).statusCode).toBe(403);
    expect((await chamar(v, 'POST', '/api/usuarios/00000000-0000-0000-0000-000000000009/redefinir-senha')).statusCode).toBe(403);
  });

  it('excluir: some da lista, não entra mais, não exclui a si mesmo e permite cadastrar de novo', async () => {
    const lista = (await chamar(admin, 'GET', '/api/usuarios')).json().usuarios;
    const eu = lista.find((u: { login: string }) => u.login === 'admin@');
    expect((await chamar(admin, 'DELETE', `/api/usuarios/${eu.id}`)).statusCode).toBe(400);
    const j = lista.find((u: { login: string }) => u.login === 'joaodavila2@');
    const cj = await entrar(app, 'joaodavila2@', '@123');
    expect((await chamar(admin, 'DELETE', `/api/usuarios/${j.id}`)).statusCode).toBe(200);
    expect((await chamar(cj, 'GET', '/api/auth/eu')).statusCode).toBe(401);
    const tent = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { usuario: 'joaodavila2@', senha: '@123' } });
    expect(tent.statusCode).toBe(401);
    expect((await chamar(admin, 'GET', '/api/usuarios')).json().usuarios.some((u: { id: string }) => u.id === j.id)).toBe(false);
    // cadastra a mesma pessoa de novo: e-mail e login ficam livres
    const novo = await chamar(admin, 'POST', '/api/usuarios', { nome: 'Joao Davila', email: 'joao2@x.com' });
    expect(novo.statusCode, novo.body).toBe(201);
    expect(novo.json().usuario.login).toBe('joaodavila2@');
    expect((await pool.query('SELECT nome FROM usuarios WHERE id = $1', [j.id])).rows[0].nome).toBe('Joao Davila'); // histórico preservado
  });

  it('online: verde logado, offline ao sair', async () => {
    const c = await entrar(app, 'vendedor@loja.com');
    const get = async () => (await chamar(admin, 'GET', '/api/usuarios')).json().usuarios.find((u: { login: string }) => u.login === 'vendedor@');
    expect((await get()).online).toBe(true);
    await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie: c } });
    expect((await get()).online).toBe(false);
    await pool.query("UPDATE usuarios SET ultimo_acesso_em = NOW() - interval '10 minutes' WHERE login = 'admin@'");
    expect((await get()).online).toBe(false);
  });

  it('log de acessos: registra entradas e apaga as de mais de 14 dias', async () => {
    await pool.query("INSERT INTO acessos_log (usuario_id, nome, login, loja_id, em) SELECT id, nome, login, loja_id, NOW() - interval '15 days' FROM usuarios WHERE login = 'vendedor@'");
    await entrar(app, 'vendedor@loja.com');
    const r = (await chamar(admin, 'GET', '/api/usuarios/acessos')).json();
    expect(r.dias).toBe(14);
    expect(r.acessos.some((a: { login: string }) => a.login === 'vendedor@')).toBe(true);
    expect((await pool.query("SELECT COUNT(*)::int AS n FROM acessos_log WHERE em < NOW() - interval '14 days'")).rows[0].n).toBe(0);
  });
});

describe('redefinir senha do Presidente com a chave de recuperação', () => {
  it('sem a variável fica desligado (503)', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/redefinir-senha-presidente', payload: { usuario: 'admin@loja.com', chave: 'x' } });
    expect(r.statusCode).toBe(503);
  });
  it('chave certa volta o Presidente para @123 com troca obrigatória; errada, não vendedor e bloqueio', async () => {
    app.config.recuperacaoChave = 'chave-secreta-de-teste';
    const url = '/api/auth/redefinir-senha-presidente';
    const chamarRec = (usuario: string, chave: string) => app.inject({ method: 'POST', url, payload: { usuario, chave } });
    expect((await chamarRec('admin@loja.com', 'chave-secreta-de-teste')).statusCode).toBe(200);
    const novo = await entrar(app, 'admin@loja.com', '@123');
    expect((await chamar(novo, 'GET', '/api/auth/eu')).json().usuario.deveTrocarSenha).toBe(true);
    // conta que não é Presidente não é redefinida por aqui
    expect((await chamarRec('vendedor@loja.com', 'chave-secreta-de-teste')).statusCode).toBe(404);
    // chave errada
    expect((await chamarRec('admin@loja.com', 'errada')).statusCode).toBe(403);
    for (let i = 0; i < 4; i++) await chamarRec('admin@loja.com', 'errada');
    expect((await chamarRec('admin@loja.com', 'chave-secreta-de-teste')).statusCode).toBe(429);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

let pool: pg.Pool; let app: FastifyInstance; let admin: string; let vend: string;
const png = (l: number) => PNG.sync.write(new PNG({ width: l, height: l })).toString('base64');
const chamar = (cookie: string, method: 'GET' | 'PUT' | 'DELETE', url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, payload });

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'vendedor@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com'); vend = await entrar(app, 'vendedor@loja.com');
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('ícone do app', () => {
  it('sem ícone: info pública e imagem 404', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/app-icone/info' });
    expect(r.json()).toMatchObject({ personalizado: false, versao: 0, podeAlterar: false });
    expect((await app.inject({ method: 'GET', url: '/api/app-icone/512' })).statusCode).toBe(404);
  });
  it('só o administrador troca; imagem fora do tamanho é recusada', async () => {
    const corpo = { icone512: png(512), icone192: png(192) };
    expect((await chamar(vend, 'PUT', '/api/app-icone', corpo)).statusCode).toBe(403);
    expect((await chamar(admin, 'PUT', '/api/app-icone', { icone512: png(100), icone192: png(192) })).statusCode).toBe(400);
    expect((await chamar(admin, 'PUT', '/api/app-icone', corpo)).statusCode).toBe(200);
  });
  it('depois de trocar é público, sobe a versão e dá para restaurar', async () => {
    const i = await app.inject({ method: 'GET', url: '/api/app-icone/info' });
    expect(i.json()).toMatchObject({ personalizado: true, versao: 1 });
    const g = await app.inject({ method: 'GET', url: '/api/app-icone/192' });
    expect(g.statusCode).toBe(200); expect(g.headers['content-type']).toBe('image/png');
    expect((await chamar(admin, 'GET', '/api/app-icone/info')).json().podeAlterar).toBe(true);
    expect((await chamar(admin, 'DELETE', '/api/app-icone')).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/app-icone/info' })).json().personalizado).toBe(false);
  });
});

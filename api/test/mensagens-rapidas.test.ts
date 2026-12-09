import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

let pool: pg.Pool;
let app: FastifyInstance;
let admin: string;
let vend: string;

type Msg = { id: string; ordem: number; titulo: string; texto: string };
const URL = '/api/mensagens-rapidas';

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN', podeVerCustos: true });
  await criarUsuario(pool, { email: 'vendedor@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  vend = await entrar(app, 'vendedor@loja.com');
});
afterAll(async () => { await app.close(); await pool.end(); });

const listar = async (cookie: string) => (await app.inject({ method: 'GET', url: URL, headers: { cookie } })).json() as {
  mensagens: Msg[]; variaveis: { loja: string; instagram: string; vendedor: string }; editar: boolean;
};

describe('mensagens rápidas', () => {
  it('exige login', async () => {
    expect((await app.inject({ method: 'GET', url: URL })).statusCode).toBe(401);
  });

  it('já vem com as 7 mensagens sugeridas + 5 de objeção [CONT-1] a [CONT-5], numeradas na ordem de envio', async () => {
    const r = await listar(vend);
    expect(r.mensagens.map((m) => m.ordem)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(r.mensagens[0]!.titulo).toBe('Boas-vindas');
    expect(r.mensagens[0]!.texto).toContain('{nome}');
    expect(r.mensagens[6]!.titulo).toBe('Lembrete da proposta');
    expect(r.mensagens.slice(7).map((m) => m.titulo.slice(0, 8))).toEqual(['[CONT-1]', '[CONT-2]', '[CONT-3]', '[CONT-4]', '[CONT-5]']);
    // Só decisões do projeto: validade de 15 dias e entrega em 12 dias úteis; nada de preço.
    const tudo = r.mensagens.map((m) => m.texto).join('\n');
    expect(tudo).toContain('15 dias');
    expect(tudo).toContain('12 dias úteis');
    expect(tudo).not.toContain('14 dias úteis');
    expect(tudo).not.toMatch(/R\$|sem juros/i);
    expect(r.variaveis.vendedor).toBe('vendedor');
    expect(r.editar).toBe(false);
    expect((await listar(admin)).editar).toBe(true);
  });

  it('vendedor só lê: não cria, não edita, não exclui, não reordena', async () => {
    const { mensagens } = await listar(vend);
    const id = mensagens[0]!.id;
    for (const [method, url] of [['POST', URL], ['PUT', `${URL}/${id}`], ['DELETE', `${URL}/${id}`], ['PUT', `${URL}/ordem`]] as const) {
      const r = await app.inject({ method, url, headers: { cookie: vend }, payload: { titulo: 'x', texto: 'y', ids: [id] } });
      expect(r.statusCode).toBe(403);
    }
  });

  it('administrador cria (vai para o fim), edita e valida', async () => {
    const novo = await app.inject({ method: 'POST', url: URL, headers: { cookie: admin }, payload: { titulo: '  Fotos  ', texto: 'Pode me mandar uma foto, {nome}?' } });
    expect(novo.statusCode).toBe(201);
    const criada = (novo.json().mensagens as Msg[]).at(-1)!;
    expect(criada).toMatchObject({ ordem: 13, titulo: 'Fotos' });

    const ed = await app.inject({ method: 'PUT', url: `${URL}/${criada.id}`, headers: { cookie: admin }, payload: { titulo: 'Fotos do vão', texto: 'Me manda uma foto?' } });
    expect(ed.statusCode).toBe(200);
    expect((ed.json().mensagens as Msg[]).find((m) => m.id === criada.id)!.titulo).toBe('Fotos do vão');

    const vazio = await app.inject({ method: 'POST', url: URL, headers: { cookie: admin }, payload: { titulo: '', texto: '' } });
    expect(vazio.statusCode).toBe(400);
    const grande = await app.inject({ method: 'POST', url: URL, headers: { cookie: admin }, payload: { titulo: 'x', texto: 'a'.repeat(1501) } });
    expect(grande.statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: `${URL}/nao-existe`, headers: { cookie: admin }, payload: { titulo: 'x', texto: 'y' } })).statusCode).toBe(404);
  });

  it('reordena com a lista completa e recusa lista desatualizada', async () => {
    const { mensagens } = await listar(admin);
    const ids = mensagens.map((m) => m.id);
    const invertida = [...ids].reverse();
    const r = await app.inject({ method: 'PUT', url: `${URL}/ordem`, headers: { cookie: admin }, payload: { ids: invertida } });
    expect(r.statusCode).toBe(200);
    expect((r.json().mensagens as Msg[]).map((m) => m.id)).toEqual(invertida);
    expect((r.json().mensagens as Msg[]).map((m) => m.ordem)).toEqual(ids.map((_, i) => i + 1));

    const faltando = await app.inject({ method: 'PUT', url: `${URL}/ordem`, headers: { cookie: admin }, payload: { ids: invertida.slice(1) } });
    expect(faltando.statusCode).toBe(409);
    const repetida = await app.inject({ method: 'PUT', url: `${URL}/ordem`, headers: { cookie: admin }, payload: { ids: [invertida[0], ...invertida.slice(0, -1)] } });
    expect(repetida.statusCode).toBe(409);
    // Volta para a ordem original.
    await app.inject({ method: 'PUT', url: `${URL}/ordem`, headers: { cookie: admin }, payload: { ids } });
  });

  it('excluir renumera a sequência sem buracos', async () => {
    const antes = (await listar(admin)).mensagens;
    const r = await app.inject({ method: 'DELETE', url: `${URL}/${antes[1]!.id}`, headers: { cookie: admin } });
    expect(r.statusCode).toBe(200);
    const depois = r.json().mensagens as Msg[];
    expect(depois).toHaveLength(antes.length - 1);
    expect(depois.map((m) => m.ordem)).toEqual(depois.map((_, i) => i + 1));
    expect(depois.some((m) => m.id === antes[1]!.id)).toBe(false);
    expect((await app.inject({ method: 'DELETE', url: `${URL}/${antes[1]!.id}`, headers: { cookie: admin } })).statusCode).toBe(404);
  });
});

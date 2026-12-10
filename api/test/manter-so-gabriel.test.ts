import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { bancoLimpo, criarUsuario, LOJA } from './ajuda.js';

let pool: pg.Pool;
const SQL = readFileSync(new URL('../db/migracoes/0065_manter_so_gabriel.sql', import.meta.url), 'utf-8');

beforeAll(async () => { pool = await bancoLimpo(); });
afterAll(async () => { await pool.end(); });
beforeEach(async () => {
  await pool.query('DELETE FROM sessoes');
  await pool.query('DELETE FROM usuarios');
});

const vivos = async () => (await pool.query<{ login: string }>(
  'SELECT login FROM usuarios WHERE excluido_em IS NULL AND login IS NOT NULL ORDER BY login')).rows.map((r) => r.login);
const sessao = (id: string) => pool.query(
  "INSERT INTO sessoes (id, usuario_id, expira_em) VALUES (md5($2) || md5($2), $1, NOW() + interval '1 day')", [id, id]);

describe('migração 0065: manter só gabriel@', () => {
  it('sem a conta ADMIN gabriel@ ativa NÃO exclui ninguém', async () => {
    await criarUsuario(pool, { email: 'maria@x.com', perfil: 'VENDEDOR' });
    await criarUsuario(pool, { email: 'gabriellypazello@x.com', perfil: 'ADMIN' });
    await pool.query("UPDATE usuarios SET login = 'gabriel2@' WHERE email = 'maria@x.com'");
    await criarUsuario(pool, { email: 'gabriel@x.com', perfil: 'GERENTE' }); // gabriel@ mas não é ADMIN
    await pool.query(SQL);
    expect((await pool.query("SELECT count(*)::int n FROM usuarios WHERE excluido_em IS NOT NULL")).rows[0].n).toBe(0);
    // gabriel@ ADMIN inativo também não vale
    await pool.query("UPDATE usuarios SET perfil = 'ADMIN', ativo = false WHERE login = 'gabriel@'");
    await pool.query(SQL);
    expect((await pool.query("SELECT count(*)::int n FROM usuarios WHERE excluido_em IS NOT NULL")).rows[0].n).toBe(0);
  });

  it('com gabriel@ ADMIN: exclui os outros (inclusive inativos), derruba sessões e não confunde gabriellypazello@', async () => {
    const g = await criarUsuario(pool, { email: 'gabriel@x.com', perfil: 'ADMIN' });
    const ly = await criarUsuario(pool, { email: 'gabriellypazello@x.com', perfil: 'ADMIN' });
    const m = await criarUsuario(pool, { email: 'maria@x.com', perfil: 'VENDEDOR' });
    await criarUsuario(pool, { email: 'joao@x.com', perfil: 'GERENTE', ativo: false });
    await sessao(g); await sessao(ly); await sessao(m);
    await pool.query(SQL);
    expect(await vivos()).toEqual(['gabriel@']);
    expect((await pool.query('SELECT usuario_id FROM sessoes')).rows.map((r) => r.usuario_id)).toEqual([g]);
    const ex = await pool.query("SELECT ativo, email, senha_hash FROM usuarios WHERE id = $1", [m]);
    expect(ex.rows[0].ativo).toBe(false);
    expect(ex.rows[0].email).toBe(`excluido-${m}@removido.invalid`);
    expect(ex.rows[0].senha_hash).toMatch(/^excluido:/);
    // o Presidente continua intacto
    const p = await pool.query('SELECT ativo, excluido_em, senha_hash FROM usuarios WHERE id = $1', [g]);
    expect(p.rows[0].ativo).toBe(true);
    expect(p.rows[0].excluido_em).toBeNull();
    expect(p.rows[0].senha_hash).not.toMatch(/^excluido:/);
  });

  it('gabriellypazello@ sem vínculo é apagada de vez; com vínculo fica excluída (histórico preservado)', async () => {
    const g = await criarUsuario(pool, { email: 'gabriel@x.com', perfil: 'ADMIN' });
    const ly = await criarUsuario(pool, { email: 'gabriellypazello@x.com', perfil: 'ADMIN' });
    await pool.query('INSERT INTO chat_preferencias (usuario_id, conversa) VALUES ($1, $2)', [ly, 'geral']);
    await pool.query(SQL);
    expect((await pool.query('SELECT 1 FROM usuarios WHERE id = $1', [ly])).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM chat_preferencias WHERE usuario_id = $1', [ly])).rowCount).toBe(0);

    // com vínculo (cliente criado por ela): o banco recusa o DELETE e ela fica só com exclusão lógica
    await pool.query('DELETE FROM migracoes_aplicadas WHERE arquivo = $1', ['0065_manter_so_gabriel.sql']);
    const ly2 = await criarUsuario(pool, { email: 'gabriellypazello@y.com', perfil: 'ADMIN' });
    await pool.query("UPDATE usuarios SET login = 'gabriellypazello@' WHERE id = $1", [ly2]);
    await pool.query(
      "INSERT INTO clientes (loja_id, nome_completo, telefone_whatsapp, criado_por_id) VALUES ($1, 'Cliente Teste', '41999990000', $2)", [LOJA, ly2]);
    await pool.query(SQL);
    const r = await pool.query('SELECT ativo, excluido_em FROM usuarios WHERE id = $1', [ly2]);
    expect(r.rowCount).toBe(1);
    expect(r.rows[0].ativo).toBe(false);
    expect(r.rows[0].excluido_em).not.toBeNull();
    expect(await vivos()).toEqual(['gabriel@']);
    void g;
  });
});

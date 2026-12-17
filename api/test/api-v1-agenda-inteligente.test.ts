import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';
import { definirProvedor, type Endereco, type Provedor } from '../src/logistica/provedores.js';
import { haversineKm } from '../src/logistica/regras.js';
import { passoDaFila } from '../src/logistica/servico.js';
import { hojeLoja } from '../src/pedidos/dias-uteis.js';

/** API da Gabrielly, item 6: sugestões, rota do dia e janelas livres, só leitura e sem expor a base. Dados fictícios; nenhum provedor real. */
let pool: pg.Pool;
let app: FastifyInstance;
let adm: string, admId: string, funcId: string, token: string;
const ceps: Record<string, { lat: number; lon: number }> = {
  '80000000': { lat: -25.3, lon: -49.3 }, // base fictícia
  '81000001': { lat: -25.48, lon: -49.31 }, // P
  '81000002': { lat: -25.5, lon: -49.3 }, // Q (perto de P)
  '83000000': { lat: -25.48, lon: -49.5 }, // longe (a mais de 15 km por rua de P)
  '80000100': { lat: -25.305, lon: -49.3 }, // perto da base
  '80000200': { lat: -25.31, lon: -49.3 },
};
const chamadas = { geo: [] as string[], matriz: 0, rota: 0 };
let provedorCaiu = false;
const falso: Provedor = {
  async geocodificar(e: Endereco) {
    chamadas.geo.push((e.cep ?? '').replace(/\D/g, ''));
    if (provedorCaiu) return { falha: 'indisponivel' };
    const c = ceps[(e.cep ?? '').replace(/\D/g, '')];
    return c ? { achou: { ...c, origem: 'CEP' } } : { falha: 'nao_achou' };
  },
  async matriz(pontos) {
    chamadas.matriz++;
    if (provedorCaiu) return null;
    const km = pontos.map((a) => pontos.map((b) => haversineKm(a, b) * 1.3));
    return { km, min: km.map((l) => l.map((v) => v * 2.4)) };
  },
  async rota(pontos) {
    chamadas.rota++;
    if (provedorCaiu) return null;
    const trechos = pontos.slice(0, -1).map((a, i) => { const km = haversineKm(a, pontos[i + 1]!) * 1.3; return { km, min: km * 2.4 }; });
    return { trechos, tracado: pontos.map((p) => [p.lat, p.lon] as [number, number]) };
  },
};
const HTTPS = { 'x-forwarded-proto': 'https' };
const req = (cookie: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const g = (url: string) => app.inject({ method: 'GET', url, headers: { ...HTTPS, authorization: `Bearer ${token}` } });
const somar = (n: number) => { const d = new Date(`${hojeLoja()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const D3 = somar(3), D5 = somar(5);
const quando = (dia: string, hora: string) => `${dia}T${hora}:00-03:00`;
let seq = 0;
async function cliente(nome: string, cep: string) {
  const { rows } = await pool.query(`INSERT INTO clientes (loja_id, nome_completo, telefone_whatsapp, cep, logradouro, numero, bairro, cidade, uf)
    VALUES ($1, $2, $3, $4, 'Rua Teste', '10', 'Bairro Teste', 'Curitiba', 'PR') RETURNING id`, [LOJA, nome, `4190000${String(++seq).padStart(4, '0')}`, cep]);
  return rows[0].id as string;
}
const visita = async (cli: string, dia: string, hora: string, resp: string, dur = 1) => (await pool.query(
  `INSERT INTO medicoes (loja_id, cliente_id, tecnico_id, status, data_agendada, duracao_horas, numero) VALUES ($1, $2, $3, 'AGENDADA', $4, $5, 'MED-' || substr(gen_random_uuid()::text, 1, 8)) RETURNING id`,
  [LOJA, cli, resp, quando(dia, hora), dur])).rows[0].id as string;
const baseDigitada = { cep: '80000-000', logradouro: 'Rua Fictícia da Base', numero: '100', bairro: 'Bairro Base', cidade: 'Curitiba', uf: 'PR' };

beforeAll(async () => {
  pool = await bancoLimpo();
  admId = await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  funcId = await criarUsuario(pool, { email: 'func@loja.com', perfil: 'MASTER_VENDAS' });
  app = await appTeste();
  adm = await entrar(app, 'admin@loja.com');
  token = (await req(adm, 'POST', '/api/api-tokens', { usuarioId: funcId, nome: 'teste' })).json().token;
  definirProvedor(falso);
});
afterAll(async () => { definirProvedor(null); await app.close(); await pool.end(); });

describe('ACEITE: Agenda inteligente pela API (só leitura)', () => {
  it('janelas livres respeitam 2h30 do fim ao início e a visita antes da instalação', async () => {
    const c = await cliente('Cliente Janela', '81000001');
    await visita(c, D3, '10:00', funcId); // 10:00-11:00
    const r = await g(`/api/v1/agenda/janelas-livres?dia=${D3}&duracaoHoras=1&tipo=MEDICAO`);
    expect(r.statusCode, r.body).toBe(200);
    // depois das 11:00 + 2h30 = 13:30 até começar às 18:00 (termina 19:00); antes das 10:00 não cabe (07:00 + 1h + 2h30 > 10:00 - nada).
    expect(r.json().janelasLivres).toEqual([{ inicioDe: '13:30', inicioAte: '18:00', terminaAte: '19:00' }]);
    expect(r.json().ocupados).toHaveLength(1);
    expect(r.json().regras.intervaloMinimoMin).toBe(150);
    // Dia sem nada: janela inteira.
    const livre = (await g(`/api/v1/agenda/janelas-livres?dia=${D5}&duracaoHoras=2`)).json();
    expect(livre.janelasLivres).toEqual([{ inicioDe: '07:00', inicioAte: '17:00', terminaAte: '19:00' }]);
    expect((await g('/api/v1/agenda/janelas-livres?dia=2026-13-45')).statusCode).toBe(400);
  });

  it('rota e sugestões: só distâncias; a base residencial nunca sai', async () => {
    await req(adm, 'PUT', '/api/logistica/config', { base: baseDigitada });
    const c1 = await cliente('Cliente 1', '81000001'), c2 = await cliente('Cliente 2', '81000002');
    await visita(c2, D3, '14:00', admId); await visita(c1, D3, '09:00', admId);
    const r = await g(`/api/v1/agenda/rota?dia=${D3}`);
    expect(r.statusCode, r.body).toBe(200);
    const j = r.json();
    expect(j.paradas.map((p: { rotulo: string }) => p.rotulo)).toEqual(['Cliente 1', 'Cliente 2']);
    expect(j.paradas[0]).toMatchObject({ ordem: 1, trechoMin: expect.any(Number), trechoKm: expect.any(Number) });
    expect(j.volta.km).toBeGreaterThan(0);
    expect(j.estimado).toBe(true);
    const texto = r.body + (await g(`/api/v1/agenda/sugestoes?de=${D3}&ate=${D5}`)).body;
    expect(texto).not.toMatch(/Fictícia da Base|80000-000|80000000|tracado|"lat"|"lon"|"base"/);
    const s = await g(`/api/v1/agenda/sugestoes?de=${D3}&ate=${D5}`);
    expect(s.statusCode, s.body).toBe(200);
    expect(s.json()).toMatchObject({ baseCadastrada: true, regras: { visitaAntesDaInstalacao: true } });
    // Sem permissão da Agenda, sem acesso; e nada foi gravado em log.
    expect((await app.inject({ method: 'GET', url: '/api/v1/agenda/rota', headers: { ...HTTPS } })).statusCode).toBe(401);
    expect((await pool.query("SELECT count(*)::int AS n FROM auditoria_log WHERE usuario_nome LIKE '%(API)'")).rows[0].n).toBe(0);
  });
});

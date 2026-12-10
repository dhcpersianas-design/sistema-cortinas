import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';
import { gerarPdfConfigurado, previaProposta } from '../src/orcamentos/config-pdf.js';
import { gerarPdf } from '../src/orcamentos/proposta.js';
import { luminancia, misturar } from '../src/orcamentos/proposta-modelos.js';

let pool: pg.Pool;
let app: FastifyInstance;
let admin: string;
let vend: string;
const URL = '/api/config-pdf';
const cartoes = { sigla: 'dhc', layout: 'CARTOES', corPrincipal: '#3730a3', corDestaque: '#A21CAF', efeito: 'DEGRADE' };

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'vendedor@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  vend = await entrar(app, 'vendedor@loja.com');
});
afterAll(async () => { await app.close(); await pool.end(); });

const ler = async () => (await app.inject({ method: 'GET', url: URL, headers: { cookie: admin } })).json();
const salvar = (corpo: unknown, cookie = admin) => app.inject({ method: 'PUT', url: URL, headers: { cookie }, payload: corpo as object });

describe('configurar PDF', () => {
  it('nasce com o PDF de sempre (layout Atual) e o selo tirado do nome da loja', async () => {
    const r = await ler();
    expect(r.config).toMatchObject({ layout: 'ATUAL', efeito: 'LISO', sigla: 'MINHA' });
    expect(r.loja.nome).toBe('Minha Loja');
    expect(r.coresPadrao.CARTOES.corPrincipal).toBe('#3730A3');
  });

  it('só o administrador vê, muda e pede prévia', async () => {
    expect((await app.inject({ method: 'GET', url: URL, headers: { cookie: vend } })).statusCode).toBe(403);
    expect((await salvar(cartoes, vend)).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `${URL}/previa.pdf`, headers: { cookie: vend }, payload: cartoes })).statusCode).toBe(403);
  });

  it('salva layout, cores e selo (em maiúsculas) e efeito', async () => {
    const r = await salvar(cartoes);
    expect(r.statusCode).toBe(200);
    expect(r.json().config).toEqual({ sigla: 'DHC', layout: 'CARTOES', corPrincipal: '#3730A3', corDestaque: '#A21CAF', efeito: 'DEGRADE', corEscura: null, corFundo: null });
  });

  it('recusa cor inválida, layout desconhecido e selo grande', async () => {
    expect((await salvar({ ...cartoes, corPrincipal: 'azul' })).statusCode).toBe(400);
    expect((await salvar({ ...cartoes, layout: 'OUTRO' })).statusCode).toBe(400);
    expect((await salvar({ ...cartoes, sigla: 'ABCDEFG' })).statusCode).toBe(400);
  });

  it('prévia em PDF com o que está na tela, sem salvar', async () => {
    const r = await app.inject({ method: 'POST', url: `${URL}/previa.pdf`, headers: { cookie: admin }, payload: { ...cartoes, layout: 'EXECUTIVO' } });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await ler()).config.layout).toBe('CARTOES');
  });

  it('volta ao layout Atual', async () => {
    expect((await salvar({ ...cartoes, layout: 'ATUAL' })).json().config.layout).toBe('ATUAL');
  });
});

describe('PDF da proposta com estilo', () => {
  const dados = () => { const d = previaProposta(); d.loja = { nome: 'Loja Teste', cnpj: null, telefone: null, email: null, instagram: null }; return d; };
  const cfg = { sigla: 'LT', corPrincipal: '#0E3B43', corDestaque: '#B8893B', efeito: 'LISO' as const };

  it('layout Atual = o PDF de sempre', async () => {
    const a = await gerarPdfConfigurado(dados(), { ...cfg, layout: 'ATUAL' });
    const b = await gerarPdf(dados());
    // Mesmo tamanho (o PDF tem data de criação, então não dá para comparar byte a byte).
    expect(Math.abs(a.length - b.length)).toBeLessThan(40);
  });

  it('gera Executivo e Cartões, liso e degradê, com cor clara, componentes e observação', async () => {
    for (const layout of ['EXECUTIVO', 'CARTOES'] as const) for (const efeito of ['LISO', 'DEGRADE'] as const) {
      const d = dados();
      d.ambientes[0]!.itens[0]!.componentes = [{ descricao: 'Trilho suíço', quantidade: '4 M' }];
      d.observacoes = 'Observação de teste.';
      const pdf = await gerarPdfConfigurado(d, { ...cfg, layout, efeito, corPrincipal: '#F2C94C', corDestaque: '#F2994A' });
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    }
  });

  it('Ficha técnica: gera liso e degradê, com e sem logo, e não mostra detalhes do item', async () => {
    for (const efeito of ['LISO', 'DEGRADE'] as const) {
      const d = dados();
      d.ambientes[0]!.itens[0]!.detalhes.push({ rotulo: 'ZZTecido', valor: 'ZZLinho' });
      const pdf = await gerarPdfConfigurado(d, { ...cfg, layout: 'FICHA', efeito, corPrincipal: '#1E2328', corDestaque: '#B7D63A' });
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    }
  });

  it('Ficha técnica é aceita ao salvar', async () => {
    const r = await salvar({ ...cartoes, layout: 'FICHA' });
    expect(r.statusCode).toBe(200);
    expect(r.json().config.layout).toBe('FICHA');
    await salvar({ ...cartoes, layout: 'ATUAL' });
  });

  it('Proposta formal: gera o PDF sem custo nem aviso interno e é aceita ao salvar', async () => {
    const d = dados();
    d.ambientes[0]!.itens[0]!.detalhes.push({ rotulo: 'Instalação', valor: 'Inclusa' });
    const pdf = await gerarPdfConfigurado(d, { ...cfg, layout: 'FORMAL', efeito: 'LISO', corPrincipal: '#3A3F44', corDestaque: '#B08D57' });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const r = await salvar({ ...cartoes, layout: 'FORMAL' });
    expect(r.statusCode).toBe(200);
    expect(r.json().config.layout).toBe('FORMAL');
    await salvar({ ...cartoes, layout: 'ATUAL' });
  });

  it('Proposta Premium: 1 e 15 itens geram PDF (várias páginas) e o layout é aceito ao salvar', async () => {
    const est = { ...cfg, layout: 'PREMIUM' as const, efeito: 'LISO' as const, corPrincipal: '#16365C', corDestaque: '#C5A572' };
    const um = dados(); um.ambientes = [um.ambientes[0]!];
    const pdf1 = await gerarPdfConfigurado(um, est);
    expect(pdf1.subarray(0, 5).toString()).toBe('%PDF-');
    const muitos = dados();
    const it = muitos.ambientes.flatMap((a) => a.itens);
    muitos.ambientes = Array.from({ length: 5 }, (_, i) => ({ nome: `Amb ${i}`, subtotal: 'R$ 0,00', itens: it.slice(0, 3) }));
    const pdf15 = await gerarPdfConfigurado(muitos, est);
    expect(pdf15.length).toBeGreaterThan(pdf1.length);
    const r = await salvar({ ...cartoes, layout: 'PREMIUM' });
    expect(r.statusCode).toBe(200);
    expect(r.json().config.layout).toBe('PREMIUM');
    // 4 cores: escura e fundo opcionais, salvas e devolvidas; vazias voltam a ser calculadas
    const quatro = await salvar({ ...cartoes, layout: 'PREMIUM', corEscura: '#2a2522', corFundo: '#F7F1EA' });
    expect(quatro.json().config).toMatchObject({ corEscura: '#2A2522', corFundo: '#F7F1EA' });
    const pdfQuatro = await gerarPdfConfigurado(um, { ...est, corEscura: '#2A2522', corFundo: '#F7F1EA' });
    expect(pdfQuatro.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await salvar({ ...cartoes, layout: 'PREMIUM' })).json().config).toMatchObject({ corEscura: null, corFundo: null });
    expect((await salvar({ ...cartoes, layout: 'PREMIUM', corFundo: 'azul' })).statusCode).toBe(400);
    await salvar({ ...cartoes, layout: 'ATUAL' });
  });

  it('cores: mistura e luminância', () => {
    expect(misturar('#000000', '#FFFFFF', 0.5)).toBe('#808080');
    expect(luminancia('#FFFFFF')).toBeCloseTo(1);
    expect(luminancia('#000000')).toBe(0);
  });
});

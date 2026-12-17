import { describe, expect, it } from 'vitest';
import { avaliarMover, custoRota, haversineKm, melhorProposta, podeAgrupar, problemas, proporHorario, type Contexto, type Dist, type Item } from '../src/logistica/regras.js';

/** Regras puras da logística por proximidade (0.0.123). Coordenadas e nomes fictícios. */
const BASE = { lat: -25.3, lon: -49.3 };
const mk = (o: Partial<Item> & { chave: string }): Item => ({
  tipo: 'INSTALACAO', id: o.chave, cat: 'INSTALACAO', responsavelId: 'r1', dia: '2026-12-21', ini: 600, fim: 720, bloco: false, periodo: null,
  ponto: { lat: -25.48, lon: -49.31 }, aproximado: false, rotulo: o.chave, endereco: 'Rua Teste, 1', assinatura: o.chave, ...o,
});
const visita = (c: string, o: Partial<Item> = {}) => mk({ chave: c, tipo: 'MEDICAO', cat: 'VISITA', ...o });
const inst = (c: string, o: Partial<Item> = {}) => mk({ chave: c, ...o });
const terc = (c: string, o: Partial<Item> = {}) => mk({ chave: c, tipo: 'TERCEIRIZADO', cat: 'INSTALACAO', ...o });
const dist: Dist = (a, b) => { const km = haversineKm(a, b) * 1.3; return { km, min: km * 2.4 }; };
const ctx = (itens: Item[], extra: Partial<Contexto> = {}): Contexto => ({
  base: BASE, cfg: { raioKm: 15, economiaMinKm: 10, economiaMinMin: 30 }, dist, hoje: '2026-12-16', agoraMin: 600, doDia: (d) => itens.filter((i) => i.dia === d), ...extra,
});
const P = { lat: -25.48, lon: -49.31 }, Q = { lat: -25.5, lon: -49.3 };

describe('quem pode agrupar', () => {
  it('instalação+instalação, terceirizado e visita+instalação sim; visita+visita e reunião não', () => {
    expect(podeAgrupar(inst('a'), inst('b'))).toBe(true);
    expect(podeAgrupar(inst('a'), terc('b'))).toBe(true);
    expect(podeAgrupar(terc('a'), terc('b'))).toBe(true);
    expect(podeAgrupar(visita('a'), inst('b'))).toBe(true);
    expect(podeAgrupar(visita('a'), terc('b'))).toBe(true);
    expect(podeAgrupar(visita('a'), visita('b'))).toBe(false);
    expect(podeAgrupar(mk({ chave: 'r', tipo: 'REUNIAO', cat: 'REUNIAO' }), inst('b'))).toBe(false);
    expect(podeAgrupar(mk({ chave: 'r', tipo: 'REUNIAO', cat: 'REUNIAO' }), visita('b'))).toBe(false);
  });
});

describe('intervalo de 2h30 e visita antes da instalação', () => {
  it('2h30 livres do FIM de um ao INÍCIO do próximo', () => {
    const a = inst('a', { ini: 480, fim: 720 }); // 08:00-12:00
    expect(problemas(inst('b', { ini: 14 * 60, fim: 16 * 60 }), [a]).map((p) => p.cod)).toEqual(['INTERVALO']); // 14:00: só 2h livres
    expect(problemas(inst('b', { ini: 14 * 60 + 30, fim: 16 * 60 }), [a])).toEqual([]);
    expect(problemas(inst('b', { ini: 11 * 60, fim: 13 * 60 }), [a]).map((p) => p.cod)).toEqual(['SOBREPOSTO']);
    // antes dele também vale
    expect(problemas(inst('b', { ini: 8 * 60, fim: 10 * 60 }), [inst('c', { ini: 12 * 60, fim: 14 * 60 })]).map((p) => p.cod)).toEqual(['INTERVALO']);
  });
  it('manhã + tarde (blocos de período) não geram aviso de intervalo, mas sobreposição sim', () => {
    const manha = terc('m', { bloco: true, periodo: 'MANHA', ini: 480, fim: 720 });
    expect(problemas(terc('t', { bloco: true, periodo: 'TARDE', ini: 780, fim: 1080 }), [manha])).toEqual([]);
    expect(problemas(terc('d', { bloco: true, periodo: 'DIA_TODO', ini: 480, fim: 1080 }), [manha]).map((p) => p.cod)).toEqual(['SOBREPOSTO']);
    // com hora digitada vale a regra normal
    expect(problemas(terc('t', { ini: 780, fim: 1080 }), [manha]).map((p) => p.cod)).toEqual(['INTERVALO']);
  });
  it('visita nunca depois da instalação, sem exceção (nem manhã + tarde)', () => {
    const instManha = inst('i', { ini: 8 * 60, fim: 12 * 60 });
    expect(problemas(visita('v', { ini: 15 * 60, fim: 16 * 60 }), [instManha]).map((p) => p.cod)).toContain('VISITA_DEPOIS');
    const manha = terc('m', { bloco: true, periodo: 'MANHA', ini: 480, fim: 720 });
    expect(problemas(visita('v', { bloco: true, ini: 780, fim: 1080 }), [manha]).map((p) => p.cod)).toContain('VISITA_DEPOIS');
    // visita antes, com folga, está certo
    expect(problemas(visita('v', { ini: 8 * 60, fim: 9 * 60 }), [inst('i', { ini: 12 * 60, fim: 14 * 60 })])).toEqual([]);
    // e instalação posta antes de uma visita também é recusada
    expect(problemas(inst('i', { ini: 8 * 60, fim: 10 * 60 }), [visita('v', { ini: 14 * 60, fim: 15 * 60 })]).map((p) => p.cod)).toContain('VISITA_DEPOIS');
  });
  it('outro dia não conta', () => {
    expect(problemas(inst('b', { dia: '2026-12-22' }), [inst('a')])).toEqual([]);
  });
});

describe('horário sugerido', () => {
  it('mantém a hora quando cabe e chega ao primeiro horário com 2h30 livres quando não', () => {
    const destino = [inst('d', { dia: '2026-12-23', ini: 10 * 60, fim: 12 * 60 })];
    expect(proporHorario(inst('m', { ini: 14 * 60, fim: 16 * 60 }), '2026-12-23', destino)).toEqual({ ini: 14 * 60 + 30, fim: 16 * 60 + 30 });
    expect(proporHorario(inst('m', { ini: 15 * 60, fim: 17 * 60 }), '2026-12-23', destino)).toEqual({ ini: 15 * 60, fim: 17 * 60 });
  });
  it('bloco de período mantém o período; só cabe se não houver conflito', () => {
    const tarde = terc('t', { bloco: true, periodo: 'TARDE', ini: 780, fim: 1080 });
    expect(proporHorario(tarde, '2026-12-23', [terc('m', { dia: '2026-12-23', bloco: true, periodo: 'MANHA', ini: 480, fim: 720 })])).toEqual({ ini: 780, fim: 1080 });
    expect(proporHorario(tarde, '2026-12-23', [terc('x', { dia: '2026-12-23', ini: 14 * 60, fim: 15 * 60 })])).toBeNull();
  });
  it('sugestão que só cabe dentro de um período já ocupado não aparece', () => {
    const diaTodo = terc('d', { dia: '2026-12-23', bloco: true, periodo: 'DIA_TODO', ini: 480, fim: 1080 });
    expect(proporHorario(inst('m', { ini: 14 * 60, fim: 15 * 60 }), '2026-12-23', [diaTodo])).toBeNull();
  });
  it('visita é encaixada ANTES da instalação; instalação de manhã não deixa visita depois', () => {
    const manha = [inst('i', { dia: '2026-12-23', ini: 8 * 60, fim: 12 * 60 })];
    expect(proporHorario(visita('v', { ini: 15 * 60, fim: 16 * 60 }), '2026-12-23', manha)).toBeNull();
    const tarde = [inst('i', { dia: '2026-12-23', ini: 15 * 60, fim: 17 * 60 })];
    expect(proporHorario(visita('v', { ini: 10 * 60, fim: 11 * 60 }), '2026-12-23', tarde)).toEqual({ ini: 10 * 60, fim: 11 * 60 });
  });
  it('hoje só horários futuros', () => {
    expect(proporHorario(inst('m', { ini: 8 * 60, fim: 10 * 60 }), '2026-12-16', [], 12 * 60)!.ini).toBeGreaterThanOrEqual(13 * 60);
  });
});

describe('economia na rota inteira dos dias', () => {
  const a = visita('a', { dia: '2026-12-23', ini: 10 * 60, fim: 11 * 60, ponto: Q });
  const b = inst('b', { dia: '2026-12-21', ini: 15 * 60, fim: 17 * 60, ponto: P });
  it('rota = base -> paradas na ordem do relógio -> base', () => {
    const r = custoRota(BASE, [b, inst('c', { ini: 8 * 60, fim: 9 * 60, ponto: Q })], dist)!;
    const esperado = (dist(BASE, Q)!.km + dist(Q, P)!.km + dist(P, BASE)!.km);
    expect(r.km).toBeCloseTo(esperado, 5);
    expect(custoRota(BASE, [], dist)).toEqual({ km: 0, min: 0 });
  });
  it('sugere juntar quando economiza e prefere remarcar a visita', () => {
    const itens = [a, b];
    const r = melhorProposta(a, b, ctx(itens));
    expect(r.proposta).toBeTruthy();
    expect(r.proposta!.mover.chave).toBe('a');
    expect(r.proposta!.dia).toBe('2026-12-21');
    expect(r.proposta!.ini).toBe(10 * 60);
    expect(r.proposta!.economia.km).toBeGreaterThan(10);
    expect(r.proposta!.antes.km).toBeGreaterThan(r.proposta!.depois.km);
  });
  it('economia calculada sobre a rota inteira: outros compromissos do dia entram na conta', () => {
    const outro = inst('o', { dia: '2026-12-21', ini: 8 * 60, fim: 9 * 60, ponto: { lat: -25.7, lon: -49.5 } }); // longe, mesmo dia de b
    const sozinho = melhorProposta(a, b, ctx([a, b])).proposta!.economia.km;
    const comOutro = melhorProposta(a, b, ctx([a, b, outro]));
    // com outro compromisso no dia, o par isolado exageraria a economia: o cálculo muda (rota inteira)
    expect(comOutro.proposta ? Math.abs(comOutro.proposta.economia.km - sozinho) : 1).toBeGreaterThan(0.01);
  });
  it('abaixo do mínimo (10 km e 30 min) não avisa', () => {
    const perto1 = inst('p1', { dia: '2026-12-21', ponto: { lat: -25.305, lon: -49.3 } });
    const perto2 = visita('p2', { dia: '2026-12-23', ponto: { lat: -25.31, lon: -49.3 } });
    const r = melhorProposta(perto1, perto2, ctx([perto1, perto2]));
    expect(r.proposta).toBeUndefined();
    expect(r.motivo).toBe('POUCA_ECONOMIA');
  });
  it('fora do raio de 15 km por rua não sugere (e o raio é ajustável)', () => {
    const longe = inst('l', { dia: '2026-12-21', ponto: { lat: -25.0, lon: -49.0 } });
    expect(melhorProposta(a, longe, ctx([a, longe])).motivo).toBe('FORA_DO_RAIO');
    expect(melhorProposta(a, longe, ctx([a, longe], { cfg: { raioKm: 200, economiaMinKm: 0, economiaMinMin: 0 } })).proposta).toBeTruthy();
  });
  it('distância ainda desconhecida: não sugere e pede as distâncias', () => {
    const r = avaliarMover(a, b, ctx([a, b], { dist: () => undefined }));
    expect(r.motivo).toBe('DISTANCIA_DESCONHECIDA');
    expect(r.faltam!.length).toBeGreaterThan(0);
  });
  it('não sugere para o passado nem para outro responsável nem visita+visita', () => {
    expect(avaliarMover(a, inst('p', { dia: '2026-12-10' }), ctx([a])).motivo).toBe('PASSADO');
    expect(avaliarMover(a, inst('o', { dia: '2026-12-21', responsavelId: 'r2' }), ctx([a])).proposta).toBeUndefined();
    expect(melhorProposta(a, visita('v2', { dia: '2026-12-21', ponto: P }), ctx([a])).proposta).toBeUndefined();
  });
  it('distância ao próprio ponto é zero', () => {
    expect(haversineKm(P, P)).toBe(0);
  });
});

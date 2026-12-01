import { describe, expect, it } from 'vitest';
import {
  PRODUTOS_SEED, alertasCores, calcularItem, coresDoProduto, criarCatalogo, descricaoComercial, lerListaCores, sincronizarCores,
  type EntradaItem, type Produto,
} from '../src/index.js';

const comCores = (sku: string, texto: string, alertas?: Record<string, string>) => (p: Produto): Produto =>
  p.sku === sku ? { ...p, metadata: sincronizarCores(texto, p.metadata, alertas) } : p;
const catalogo = criarCatalogo(PRODUTOS_SEED
  .map(comCores('PER-001', 'BRANCO;BEGE;PALHA;ROSA', { PALHA: 'EM_FALTA', ROSA: 'FORA_DE_LINHA' }))
  .map(comCores('TEC-001', 'Areia, Off White')));

const persiana = (cor?: string): EntradaItem => ({
  tipo: 'PERSIANA',
  entrada: {
    sku: 'PER-001', medida: { tipo: 'PRODUCAO', largura: '1.40', altura: '1.60' },
    acionamento: 'MANUAL', ladoComando: 'DIREITO', sentidoEnrolamento: 'NORMAL',
    ...(cor ? { cores: { 'PER-001': cor } } : {}),
  },
});
const codigos = (i: EntradaItem) => alertasCores(i.tipo, i.entrada as never, catalogo).map((a) => `${a.codigo}:${a.severidade}`);

describe('lista de cores no campo Coleção / cor', () => {
  it('separa por vírgula ou ponto e vírgula, sem vazias nem repetidas', () => {
    expect(lerListaCores('BRANCO; bege ,PALHA;;branco')).toEqual(['BRANCO', 'bege', 'PALHA']);
  });
  it('sem separador continua texto livre (nenhuma cor para escolher)', () => {
    expect(lerListaCores('Coleção Basic')).toEqual([]);
    expect(sincronizarCores('Coleção Basic', { cores: [{ nome: 'X', alerta: 'DISPONIVEL' }], largura_rolo: 3 })).toEqual({ largura_rolo: 3 });
  });
  it('mantém o alerta de cada cor ao editar a lista e aceita o marcado agora', () => {
    const m1 = sincronizarCores('BRANCO;BEGE', {}, { BEGE: 'EM_FALTA' });
    const m2 = sincronizarCores('Branco; Bege; Palha', m1);
    expect(m2.cores).toEqual([
      { nome: 'Branco', alerta: 'DISPONIVEL' }, { nome: 'Bege', alerta: 'EM_FALTA' }, { nome: 'Palha', alerta: 'DISPONIVEL' },
    ]);
    const m3 = sincronizarCores('Branco; Bege; Palha', m2, { bege: 'DISPONIVEL' });
    expect((m3.cores as { alerta: string }[])[1]!.alerta).toBe('DISPONIVEL');
  });
  it('não mexe no resto do metadata', () => {
    expect(sincronizarCores('A;B', { larg_max: 2.8 }).larg_max).toBe(2.8);
  });
  it('produto sem lista não pede cor', () => {
    expect(coresDoProduto(catalogo.obter('PER-002'))).toEqual([]);
    expect(coresDoProduto(catalogo.obter('PER-001')).map((c) => c.nome)).toEqual(['BRANCO', 'BEGE', 'PALHA', 'ROSA']);
  });
});

describe('cor no orçamento', () => {
  it('produto com cores sem cor escolhida: crítico (não envia)', () => {
    expect(codigos(persiana())).toEqual(['COR_NAO_ESCOLHIDA:CRITICO']);
  });
  it('cor disponível: sem alerta; aceita maiúscula/acento diferentes', () => {
    expect(codigos(persiana('branco'))).toEqual([]);
  });
  it('em falta só avisa; fora de linha bloqueia; cor apagada do cadastro bloqueia', () => {
    expect(codigos(persiana('PALHA'))).toEqual(['COR_EM_FALTA:ATENCAO']);
    expect(codigos(persiana('ROSA'))).toEqual(['COR_FORA_DE_LINHA:CRITICO']);
    expect(codigos(persiana('VERDE'))).toEqual(['COR_FORA_DO_CADASTRO:CRITICO']);
  });
  it('produto sem cores segue como antes', () => {
    const i = persiana();
    (i.entrada as { sku: string }).sku = 'PER-002';
    expect(codigos(i)).toEqual([]);
  });
  it('a cor vai na descrição do cliente e na descrição do componente (compra e produção)', () => {
    const i = persiana('branco');
    expect(descricaoComercial(i, catalogo)).toBe('Persiana Rolo Tela Solar 3% na cor BRANCO (1,40 m x 1,60 m)');
    const r = calcularItem(i, [], catalogo);
    expect(r.componentes.find((c) => c.sku === 'PER-001')!.descricao).toMatch(/· Cor: BRANCO$/);
    expect(r.alertas.some((a) => a.codigo.startsWith('COR_'))).toBe(false);
  });
  it('cortina: tecido com cor; forro sem lista não pede cor', () => {
    const c: EntradaItem = {
      tipo: 'CORTINA',
      entrada: {
        larguraTrilho: '3.00', alturaPronta: '2.60', numFolhas: 2, confeccao: 'WAVE',
        tecido: { sku: 'TEC-001' }, forro: { sku: 'TEC-002' }, skus: { trilho: 'TRI-002' },
        cores: { 'TEC-001': 'off white' },
      },
    };
    expect(codigos(c)).toEqual([]);
    expect(descricaoComercial(c, catalogo)).toContain('em Linho Sintetico Gaze na cor Off White c/ forro');
    const sem = { ...c, entrada: { ...c.entrada, cores: {} } } as EntradaItem;
    expect(codigos(sem)).toEqual(['COR_NAO_ESCOLHIDA:CRITICO']);
  });
});

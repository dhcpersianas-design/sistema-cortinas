import { describe, expect, it } from 'vitest';
import {
  ALERTA_VAO_INTEIRO, calcularCortina, criarCatalogo, ehTipoBarra, partesSku, PRODUTOS_SEED, proximoDoPrefixo, sugerirSku, TIPOS_BARRA,
  type EntradaCortina, type ModeloCortinaItem, type Produto,
} from '../src/index.js';

/** Confecção do modelo (MOW-0001) e os tipos de barra, como na migração 0033: venda = 2x custo (markup 100%). */
const extras: Produto[] = [
  { sku: 'MOW-0001', nome: 'Confecção Cortina Wave + Franzido', unidade: 'ML', custoUnitario: '70.00', precoVendaUnitario: '140.00', metadata: {} },
  ...TIPOS_BARRA.map((t, n): Produto => ({
    sku: `MOW-${String(n + 2).padStart(4, '0')}`, nome: `Barra ${t.nome}`, unidade: 'ML',
    custoUnitario: t.custo, precoVendaUnitario: (Number(t.custo) * 2).toFixed(2), metadata: { tipo_barra: t.chave },
  })),
];
const catalogo = criarCatalogo([...PRODUTOS_SEED, ...extras]);
const skuDe = (chave: string) => extras.find((p) => p.metadata?.['tipo_barra'] === chave)!.sku;

const modelo: ModeloCortinaItem = {
  nome: 'Wave + forro', maoObra: 'MOW-0001',
  acessorios: [{ sku: 'DES-002', aplica: 'PRIMARIO', regra: 'DESLIZANTE' }, { sku: 'FIX-002', aplica: 'CORTINA', regra: 'GARRA' }],
};
const base = (x: Partial<EntradaCortina> = {}): EntradaCortina => ({
  larguraTrilho: '2.00', alturaPronta: '2.00', numFolhas: 2, confeccao: 'WAVE',
  tecido: { sku: 'TEC-001' }, forro: { sku: 'TEC-002' }, skus: { trilho: 'TRI-002' }, modelo, ...x,
});

describe('tipo de barra (Gabriel, 01/12/2026)', () => {
  it('Padrão: nenhum componente a mais', () => {
    const r = calcularCortina(base(), catalogo);
    expect(r.componentes.some((c) => ehTipoBarra(catalogo.obter(c.sku)))).toBe(false);
    expect(r.especificacaoTecnica.tipoBarra).toBeUndefined();
  });

  it('Ponta Palito em 2 m: custo R$ 20,00 e venda R$ 40,00, pela largura do trilho igual à confecção', () => {
    const r = calcularCortina(base({ tipoBarra: skuDe('PONTA_PALITO') }), catalogo);
    const barra = r.componentes.find((c) => c.sku === skuDe('PONTA_PALITO'))!;
    const confeccao = r.componentes.find((c) => c.sku === 'MOW-0001')!;
    expect(barra.quantidade.toString()).toBe('2');
    expect(barra.quantidade.toString()).toBe(confeccao.quantidade.toString());
    expect(barra.custoTotal.toFixed(2)).toBe('20.00');
    expect(barra.precoTotal.toFixed(2)).toBe('40.00');
    expect(barra.formulaLog).toContain('largura do trilho 2.00 m');
    expect(r.especificacaoTecnica.tipoBarra).toEqual({ sku: skuDe('PONTA_PALITO'), nome: 'Barra Ponta Palito' });
  });

  it.each([['SOUTACHE', '5.00'], ['THOMA_1', '5.00'], ['THOMA_2', '10.00'], ['THOMA_3', '15.00']])('%s em 3,50 m cobra valor x largura', (chave, custo) => {
    const r = calcularCortina(base({ larguraTrilho: '3.50', tipoBarra: skuDe(chave) }), catalogo);
    const barra = r.componentes.find((c) => c.sku === skuDe(chave))!;
    expect(barra.custoTotal.toFixed(2)).toBe((Number(custo) * 3.5).toFixed(2));
    expect(barra.precoTotal.toFixed(2)).toBe((Number(custo) * 2 * 3.5).toFixed(2));
  });

  it('também na cortina montada à mão (sem modelo)', () => {
    const r = calcularCortina(base({ modelo: undefined, tipoBarra: skuDe('SOUTACHE'), larguraTrilho: '1.50' }), catalogo);
    expect(r.componentes.find((c) => c.sku === skuDe('SOUTACHE'))!.precoTotal.toFixed(2)).toBe('15.00');
  });

  it('tipo de barra sem cadastro vira alerta, sem travar o orçamento', () => {
    const r = calcularCortina(base({ tipoBarra: 'MOW-9999' }), catalogo);
    expect(r.alertas.some((a) => a.codigo === 'SKU_AUXILIAR_AUSENTE' && a.skuSugerido === 'MOW-9999')).toBe(true);
  });
});

describe('Vão Inteiro Por Junção (largura acima de 6,00 m)', () => {
  it('8,00 x 2,50: uma cortina só, aviso informativo, trilho em 6 m + 2 m e nenhum custo de junção', () => {
    const r = calcularCortina(base({ larguraTrilho: '8.00', alturaPronta: '2.50' }), catalogo);
    const a = r.alertas.find((x) => x.codigo === ALERTA_VAO_INTEIRO)!;
    expect(a.severidade).toBe('INFO');
    expect(a.mensagem).toContain('Vão Inteiro Por Junção');
    expect(r.especificacaoTecnica.vaoInteiroJuncao).toBe(true);
    expect(r.componentes.filter((c) => c.sku === 'TRI-002').reduce((s, c) => s + c.quantidade.toNumber(), 0)).toBe(8);
    expect(r.componentes.some((c) => c.sku === 'FIX-003')).toBe(false); // emenda não entra
    expect(r.alertas.filter((x) => x.severidade !== 'INFO' && x.codigo !== 'CORTE_EM_TIRAS')).toEqual([]);
  });

  it('até 6,00 m não marca', () => {
    const r = calcularCortina(base({ larguraTrilho: '6.00' }), catalogo);
    expect(r.alertas.some((x) => x.codigo === ALERTA_VAO_INTEIRO)).toBe(false);
    expect(r.especificacaoTecnica.vaoInteiroJuncao).toBeUndefined();
  });
});

describe('SKU automático (Gabriel, 01/12/2026)', () => {
  it('separa letras e número', () => {
    expect(partesSku('MOW-0007')).toEqual({ prefixo: 'MOW-', numero: 7, digitos: 4 });
    expect(partesSku('armtec-0120')).toEqual({ prefixo: 'ARMTEC-', numero: 120, digitos: 4 });
    expect(partesSku('SEMNUMERO')).toBeNull();
    expect(partesSku('1234')).toBeNull();
  });

  it('último MOW-0007 -> novo MOW-0008, mantendo os dígitos', () => {
    expect(proximoDoPrefixo('MOW-', ['MOW-0001', 'MOW-0007', 'MOW-0003'])).toBe('MOW-0008');
    expect(proximoDoPrefixo('TEC-', ['TEC-009', 'TEC-010'])).toBe('TEC-011');
    expect(proximoDoPrefixo('NOVO-', [])).toBe('NOVO-0001');
  });

  it('não repete SKU que já existe em outra categoria', () => {
    const todos = ['MOW-0001', 'MOW-0007', 'MOW-0008']; // MOW-0008 cadastrado em outra subcategoria
    expect(sugerirSku(['MOW-0001', 'MOW-0007'], todos).sugestao).toBe('MOW-0009');
  });

  it('referência é o último cadastro da subcategoria; os outros prefixos viram alternativas', () => {
    const r = sugerirSku(['ARMTEC-0010', 'CORTEC-0040', 'ARMTEC-0011'], ['ARMTEC-0010', 'ARMTEC-0011', 'CORTEC-0040']);
    expect(r).toEqual({ sugestao: 'ARMTEC-0012', alternativas: ['CORTEC-0041'] });
  });

  it('subcategoria vazia: sem sugestão (o administrador digita o primeiro)', () => {
    expect(sugerirSku([], ['MOW-0001'])).toEqual({ sugestao: null, alternativas: [] });
  });
});

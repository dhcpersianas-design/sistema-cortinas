import { describe, expect, it } from 'vitest';
import { aplicarTamanho, contarCaracteres, extrairTipo, LIMITES, normalizarEspacos, TETO_ABSOLUTO, TIPOS, validarReescrita, type Reescritor } from '../src/whatsapp/robo/tamanho.js';
import { filtrarSaida } from '../src/whatsapp/robo/filtro.js';

/** Tamanho e formato das mensagens do robô (manual v5, 19/12/2026): só lógica pura, sem banco e sem rede. */
const longa = (tipo: string, n: number, fim = ' Qual a medida da janela?') => `[${tipo}] ${'Texto de teste da persiana. '.repeat(40).slice(0, n - fim.length)}${fim}`;
const nunca: Reescritor = async () => { throw new Error('não deveria reescrever'); };

describe('etiqueta do tipo e normalização', () => {
  it('tira a etiqueta do começo (nunca vai ao cliente), com ou sem acento, e sem etiqueta vale coleta', () => {
    expect(extrairTipo('[fechamento] Perfeito.')).toMatchObject({ tipo: 'fechamento', texto: 'Perfeito.', identificado: true });
    expect(extrairTipo('[Explicação]  Olha só')).toMatchObject({ tipo: 'explicacao', texto: 'Olha só', identificado: true });
    expect(extrairTipo('[saudação] Oi!')).toMatchObject({ tipo: 'saudacao', texto: 'Oi!' });
    expect(extrairTipo('Oi, tudo bem?')).toMatchObject({ tipo: 'coleta', texto: 'Oi, tudo bem?', identificado: false });
    expect(extrairTipo('[inventado] Oi')).toMatchObject({ tipo: 'coleta', texto: 'Oi', identificado: false });
    for (const t of TIPOS) expect(extrairTipo(`[${t}] x`).tipo).toBe(t);
  });
  it('normaliza espaços e quebras sem mudar o sentido; no máximo 2 blocos', () => {
    expect(normalizarEspacos('  Oi   tudo  bem?  \n\n\n\n  Qual a medida?  ')).toBe('Oi tudo bem?\n\nQual a medida?');
    expect(normalizarEspacos('a\n\nb\n\nc')).toBe('a\nb\n\nc');
  });
  it('conta caracteres visíveis, emoji como um', () => {
    expect(contarCaracteres('Oi 😊')).toBe(4);
    expect(contarCaracteres('a\nb')).toBe(3);
  });
});

describe('limites por tipo', () => {
  it('tabela do Gabriel e teto absoluto de 400', () => {
    expect(LIMITES).toEqual({
      saudacao: { alvo: 160, max: 200 }, coleta: { alvo: 220, max: 280 }, foto: { alvo: 240, max: 300 },
      explicacao: { alvo: 300, max: 380 }, fechamento: { alvo: 240, max: 300 }, aviso: { alvo: 110, max: 140 },
    });
    expect(TETO_ABSOLUTO).toBe(400);
    for (const t of TIPOS) expect(LIMITES[t].max).toBeLessThanOrEqual(TETO_ABSOLUTO);
  });
  it('mensagem dentro do limite: segue como está, sem chamar a reescrita', async () => {
    const r = await aplicarTamanho('[coleta] Para esse sol na TV, tecido leve com forro resolve.\n\nVocê tem a medida aproximada da janela?', nunca);
    expect(r).toMatchObject({ reescreveu: false, aceita: null, acimaDoMaximo: false, tipo: 'coleta' });
    expect(r.texto).toBe('Para esse sol na TV, tecido leve com forro resolve.\n\nVocê tem a medida aproximada da janela?');
  });
  it('exatamente no máximo ainda passa; um caractere acima reescreve (cada tipo usa o seu máximo)', async () => {
    for (const t of TIPOS) {
      const max = LIMITES[t].max;
      const dentro = await aplicarTamanho(longa(t, max), nunca);
      expect(dentro.reescreveu, t).toBe(false);
      expect(dentro.depois, t).toBe(max);
      let chamadas = 0;
      const fora = await aplicarTamanho(longa(t, max + 1), async () => { chamadas++; return null; });
      expect(chamadas, t).toBe(1);
      expect(fora.reescreveu, t).toBe(true);
    }
  });
  it('sem etiqueta aplica o limite da coleta normal (280)', async () => {
    let chamou = false;
    await aplicarTamanho(longa('x', 290).replace('[x] ', ''), async () => { chamou = true; return null; });
    expect(chamou).toBe(true);
    const ok = await aplicarTamanho(longa('x', 270).replace('[x] ', ''), nunca);
    expect(ok.reescreveu).toBe(false);
  });
});

describe('reescrita (no máximo uma, sempre validada)', () => {
  const original = 'Vi a foto, a persiana que você tem hoje parece uma double vision, que alterna faixas de luz e privacidade e não foi feita para escurecer de vez. Para fechar as frestas das laterais eu indico caixa box blackout, que tem guias e fecha melhor a entrada de luz. Também vi que a janela é de correr e que o sol bate forte pela manhã, o que reforça essa indicação. Qual a medida da janela, mais ou menos, 1,80 x 1,50?';
  const ok = 'Vi a foto. A double vision atual não escurece de verdade. Para fechar as frestas, indico caixa box blackout. Qual a medida da janela, mais ou menos, 1,80 x 1,50?';

  it('reescrita válida e dentro do limite é enviada, com custo registrado', async () => {
    let chamadas = 0; let pedido = '';
    const r = await aplicarTamanho(`[foto] ${original}`, async (p) => { chamadas++; pedido = p.original; return { texto: ok, custoBrl: 0.0123 }; });
    expect(chamadas).toBe(1);
    expect(pedido).toBe(original);
    expect(r).toMatchObject({ texto: ok, reescreveu: true, aceita: true, motivoDescarte: null, acimaDoMaximo: false, custoBrl: 0.0123, tipo: 'foto' });
    expect(r.antes).toBeGreaterThan(LIMITES.foto.max);
    expect(r.depois).toBeLessThanOrEqual(LIMITES.foto.max);
  });
  it('reescrita que muda a medida é descartada e vale a original', async () => {
    const r = await aplicarTamanho(`[foto] ${original}`, async () => ({ texto: ok.replace('1,80 x 1,50', '1,90 x 1,50') }));
    expect(r).toMatchObject({ texto: original, aceita: false, motivoDescarte: 'ALTEROU_NUMERO_OU_MEDIDA' });
  });
  it('reescrita que inventa número ou percentual é descartada', async () => {
    expect(validarReescrita(original, `${ok} Fica 70% mais escuro`)).toBe('FILTRO_PERCENTUAL');
    expect(validarReescrita(original, ok.replace('Qual', 'Em 2 dias. Qual'))).toBe('ALTEROU_NUMERO_OU_MEDIDA');
  });
  it('reescrita sem a pergunta final é descartada', async () => {
    const r = await aplicarTamanho(`[foto] ${original}`, async () => ({ texto: 'Vi a foto. A double vision atual não escurece de verdade. Indico caixa box blackout.' }));
    expect(r).toMatchObject({ texto: original, aceita: false, motivoDescarte: 'PERDEU_PERGUNTA' });
  });
  it('reescrita que acrescenta prazo, visita, bairro, desconto ou nome é descartada', () => {
    expect(validarReescrita(original, ok.replace('Qual', 'Passo aí amanhã. Qual'))).toBe('ACRESCENTOU_TERMO');
    expect(validarReescrita(original, ok.replace('Qual', 'Podemos agendar visita. Qual'))).toBe('ACRESCENTOU_TERMO');
    expect(validarReescrita(original, ok.replace('Vi a foto.', 'Vi a foto, Carlos.'))).toBe('ACRESCENTOU_NOME');
  });
  it('reescrita que fura as travas do filtro (preço, grátis) é descartada', () => {
    expect(validarReescrita(original, ok.replace('Qual', 'Sai por R$ 900. Qual'))).toBe('FILTRO_PRECO');
    expect(validarReescrita(original, ok.replace('Qual', 'É sem custo. Qual'))).toMatch(/^FILTRO_/);
  });
  it('reescrita que não encurtou ou veio vazia é descartada', async () => {
    expect(validarReescrita(original, original.replace('Qual', 'Qual, de verdade,'))).toBe('NAO_ENCURTOU');
    expect(validarReescrita(original, '   ')).toBe('VAZIA');
    const r = await aplicarTamanho(`[foto] ${original}`, async () => ({ texto: '' }));
    expect(r).toMatchObject({ texto: original, aceita: false, motivoDescarte: 'FALHOU_OU_VAZIA' });
  });
  it('falha da chamada de reescrita: o cliente recebe a original, sem truncar, e o erro não sobe', async () => {
    const r = await aplicarTamanho(`[foto] ${original}`, async () => { throw new Error('rede'); });
    expect(r).toMatchObject({ texto: original, reescreveu: true, aceita: false, motivoDescarte: 'FALHOU_OU_VAZIA' });
    expect(r.depois).toBe(r.antes);
    const nulo = await aplicarTamanho(`[foto] ${original}`, async () => null);
    expect(nulo.texto).toBe(original);
  });
  it('reescrita que ainda passa do máximo (mas é válida e menor) vale e fica marcada como falha de qualidade; acima de 400 também', async () => {
    const grande = `[explicacao] ${'Frase de teste sobre persiana. '.repeat(20)}Qual a medida?`;
    const quase = `${'Frase de teste sobre persiana. '.repeat(14)}Qual a medida?`;
    const r = await aplicarTamanho(grande, async () => ({ texto: quase }));
    expect(r.aceita).toBe(true);
    expect(r.acimaDoMaximo).toBe(true);
    expect(r.acimaDoTeto).toBe(true);
    expect(r.depois).toBeLessThan(r.antes);
  });
  it('nunca faz 3ª chamada nem trunca: a reescrita é chamada uma única vez', async () => {
    let n = 0;
    await aplicarTamanho(longa('coleta', 500), async () => { n++; return { texto: longa('coleta', 450).replace('[coleta] ', '') }; });
    expect(n).toBe(1);
  });
});

describe('exemplos do manual v5 passam no filtro de saída e dentro do limite', () => {
  it.each([
    ['explicacao', 'A diferença é a abertura do tecido:\n1%: mais sombra e privacidade\n3%: equilíbrio, a mais usada\n5%: mais vista, menos filtro\n\nÉ para qual ambiente?'],
    ['fechamento', 'Perfeito, Ana. Vou montar a proposta da cortina cinza clara motorizada, 2,80 x 2,60, sem chutar valor.\n\nTe retorno por aqui o quanto antes. Quer que eu inclua uma visita para medir?'],
    ['foto', 'Vi a foto. A double vision atual não escurece de verdade.\n\nPara fechar as frestas, indico caixa box blackout. Qual a medida da janela, mais ou menos?'],
    ['coleta', 'Para esse sol na TV, tecido leve com forro resolve sem escurecer a sala.\n\nVocê tem a medida aproximada da janela?'],
  ])('%s', async (tipo, texto) => {
    const r = await aplicarTamanho(`[${tipo}] ${texto}`, nunca);
    expect(r.reescreveu).toBe(false);
    expect(r.depois).toBeLessThanOrEqual(LIMITES[tipo as keyof typeof LIMITES].alvo);
    expect(filtrarSaida(r.texto).ok).toBe(true);
  });
});

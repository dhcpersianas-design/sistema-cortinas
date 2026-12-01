import { describe, expect, it } from 'vitest';
import { adicionaisCompativeis, bandosDoModelo, calcularItem, calcularPersiana, criarCatalogo, descricaoComercial, PRODUTOS_SEED, regrasDoModelo, type Produto } from '../src/index.js';

const MAGIC: Produto = {
  sku: 'TST-MAGIC', nome: 'Cortina Magic Translúcida', unidade: 'M2', custoUnitario: '242.00', precoVendaUnitario: '484.00',
  metadata: {
    alt_max: 3.5, prazo_fabrica_dias: 7, enrolavel: false, motor_incluso: true,
    acionamentos: ['DD', 'DE', 'D', 'E', 'EL', 'ED'],
    limites_por_opcao: { MOTORIZADO: { alt_max: 3.5 } },
    adicionais: [
      { codigo: 'TRILHO_MOTORIZADO', rotulo: 'Trilho motorizado', tipo: 'CUSTO_ML', valor: 385, automatico: { motorizado: true } },
      { codigo: 'MOTOR_WIFI', rotulo: 'Motor Magic Wi-Fi com controle 6 canais', tipo: 'CUSTO_PECA', valor: 715, automatico: { motorizado: true } },
    ],
  },
};

const ROMANA: Produto = {
  sku: 'TST-ROM', nome: 'Romana Almansa Translúcido', unidade: 'M2', custoUnitario: '155.15', precoVendaUnitario: '310.30',
  metadata: {
    area_min: 1.2, larg_max: 3.0, alt_max: 4.0, area_max: 4.0, larg_max_consulta: 6, alt_max_consulta: 6,
    enrolavel: false, avisos: ['Comando com corrente bola nº 10.'],
    limites_por_opcao: { CASCATA: { alt_max: 3.0, area_max: 3.0 } },
    adicionais: [
      { codigo: 'CASCATA', rotulo: 'Romana cascata', tipo: 'CUSTO_M2', valor: 55, descricao: 'cascata' },
      { codigo: 'DEGRADE', rotulo: 'Degradê', tipo: 'PCT', valor: 10 },
      { codigo: 'COMANDO_ALIVIO', rotulo: 'Comando de alívio', tipo: 'CUSTO_PECA', valor: 26.75, sugerir_area_acima: 3 },
    ],
  },
};

const PH25: Produto = {
  sku: 'TST-PH25', nome: 'PH 25 mm Básica', unidade: 'M2', custoUnitario: '96.30', precoVendaUnitario: '192.60',
  metadata: {
    area_min: 1.0, larg_min_producao: 0.25, enrolavel: false,
    adicionais: [{ codigo: 'LARGURA_ESTREITA', rotulo: 'Largura menor que 0,36 m', tipo: 'PCT', valor: 25, automatico: { larg_menor_que: 0.36 } }],
  },
};

const cat = criarCatalogo([...PRODUTOS_SEED, MAGIC, ROMANA, PH25]);
const base = { ladoComando: 'DIREITO' as const, sentidoEnrolamento: 'NORMAL' as const };

describe('linhas de persiana das tabelas de fornecedor', () => {
  it('Magic motorizada: exemplo da tabela (2,50 x 3,00) dá R$ 3.492,50 de custo, sem motor avulso', () => {
    const r = calcularPersiana({ ...base, sku: 'TST-MAGIC', medida: { tipo: 'PRODUCAO', largura: '2.50', altura: '3.00' }, acionamento: 'MOTORIZADO' }, cat);
    const magic = r.componentes.find((c) => c.sku === 'TST-MAGIC')!;
    expect(magic.custoTotal.toFixed(2)).toBe('3492.50');
    expect(magic.precoTotal.toFixed(2)).toBe('6985.00');
    expect(r.componentes.map((c) => c.sku)).not.toContain('MOT-001');
    expect(r.componentes.map((c) => c.sku)).not.toContain('MOT-002');
  });

  it('Magic manual: só o m² da tabela', () => {
    const r = calcularPersiana({ ...base, sku: 'TST-MAGIC', medida: { tipo: 'PRODUCAO', largura: '2.50', altura: '3.00' }, acionamento: 'MANUAL' }, cat);
    expect(r.componentes.find((c) => c.sku === 'TST-MAGIC')!.custoTotal.toFixed(2)).toBe('1815.00');
  });

  it('Romana cascata: +R$ 55/m² no custo e a venda segue o markup; degradê soma %', () => {
    const r = calcularPersiana({ ...base, sku: 'TST-ROM', medida: { tipo: 'PRODUCAO', largura: '1.00', altura: '2.00' }, acionamento: 'MANUAL', adicionais: ['CASCATA', 'DEGRADE'] }, cat);
    const c = r.componentes.find((x) => x.sku === 'TST-ROM')!;
    // 2 m² x (155,15 x 1,10 + 55) = 451,33 ; venda 2 x (310,30 x 1,10 + 110) = 902,66
    expect(c.custoTotal.toFixed(2)).toBe('451.33');
    expect(c.precoTotal.toFixed(2)).toBe('902.66');
    expect(c.formulaLog).toMatch(/Romana cascata/);
    expect(descricaoComercial({ tipo: 'PERSIANA', entrada: { ...base, sku: 'TST-ROM', medida: { tipo: 'PRODUCAO', largura: '1.00', altura: '2.00' }, acionamento: 'MANUAL', adicionais: ['CASCATA', 'DEGRADE'] } }, cat))
      .toBe('Romana Almansa Translúcido, cascata (1,00 m x 2,00 m)');
  });

  it('acima do recomendado é PERDA DE GARANTIA (crítico); acima do sob consulta é crítico; cascata baixa a altura máxima', () => {
    const alertas = (l: string, h: string, ad: string[] = []) => calcularPersiana({ ...base, sku: 'TST-ROM', medida: { tipo: 'PRODUCAO', largura: l, altura: h }, acionamento: 'MANUAL', adicionais: ad }, cat).alertas;
    expect(alertas('0.80', '3.50').map((a) => a.codigo)).toEqual([]);
    expect(alertas('0.80', '3.50', ['CASCATA']).map((a) => a.codigo)).toContain('PERDA_GARANTIA');
    const consulta = alertas('3.50', '1.00').find((a) => a.codigo === 'PERDA_GARANTIA')!;
    expect(consulta.severidade).toBe('CRITICO');
    expect(consulta.mensagem).toMatch(/^PERDA DE GARANTIA/);
    // 3,50 m num tecido de até 3,00 m: sugere 2 módulos de 1,75 m.
    expect(consulta.pecasSugeridas).toBe(2);
    expect(consulta.mensagem).toContain('dividir em 2 módulos de 1.75m');
    const excede = alertas('6.50', '1.00').find((a) => a.codigo === 'LARGURA_EXCEDE_ROLO')!;
    expect(excede.severidade).toBe('CRITICO');
    expect(excede.pecasSugeridas).toBe(3);
    expect(alertas('2.00', '2.00').map((a) => a.codigo)).toContain('ADICIONAL_AUTOMATICO');
    expect(() => alertas('1.00', '1.00', ['NAO_EXISTE'])).toThrow(/não existe/);
  });

  it('PH: largura estreita soma 25% sozinha e abaixo da mínima produzida é crítico; sem alerta de telescopagem', () => {
    const r = calcularPersiana({ ...base, sku: 'TST-PH25', medida: { tipo: 'PRODUCAO', largura: '0.30', altura: '1.50' }, acionamento: 'MANUAL' }, cat);
    const c = r.componentes.find((x) => x.sku === 'TST-PH25')!;
    expect(c.custoTotal.toFixed(2)).toBe('120.38'); // 1,00 m² mínimo x 96,30 x 1,25
    expect(r.alertas.map((a) => a.codigo)).not.toContain('RISCO_TELESCOPAGEM');
    const r2 = calcularPersiana({ ...base, sku: 'TST-PH25', medida: { tipo: 'PRODUCAO', largura: '0.20', altura: '1.50' }, acionamento: 'MANUAL' }, cat);
    expect(r2.alertas.find((a) => a.codigo === 'LARGURA_ABAIXO_PRODUCAO')!.severidade).toBe('CRITICO');
  });

  it('modelo de acionamento fora da lista da linha dá erro', () => {
    expect(() => calcularPersiana({ ...base, sku: 'TST-MAGIC', medida: { tipo: 'PRODUCAO', largura: '1', altura: '1' }, acionamento: 'MANUAL', modeloAcionamento: 'SPT' }, cat)).toThrow(/SPT/);
  });

  it('quadro do vendedor mostra sob consulta, avisos e opcionais', () => {
    const r = regrasDoModelo({ tipo: 'PERSIANA', persiana: 'TST-ROM', acionamento: 'MANUAL' }, (s) => { try { return cat.obter(s); } catch { return undefined; } });
    const t = Object.fromEntries(r.map((x) => [x.titulo, x.texto]));
    expect(t['Largura máxima']).toMatch(/sob consulta/);
    expect(t['Área máxima']).toMatch(/4,00 m²/);
    expect(t['Opcionais']).toMatch(/Romana cascata \(\+R\$ 55,00 de custo por m²\)/);
    expect(r.map((x) => x.titulo)).not.toContain('Proporção');
  });
});

describe('item só de serviço', () => {
  it('soma os serviços escolhidos, sem medidas', () => {
    const r = calcularItem({ tipo: 'SERVICO', entrada: { servicos: [{ sku: 'INS-001', quantidade: '3' }] } }, [], cat);
    const srv = PRODUTOS_SEED.find((p) => p.sku === 'INS-001')!;
    expect(r.tipo).toBe('SERVICO');
    expect(r.vendaTotal.toFixed(2)).toBe((Number(srv.precoVendaUnitario) * 3).toFixed(2));
    expect(r.larguraProducao.toNumber()).toBe(0);
    expect(descricaoComercial({ tipo: 'SERVICO', entrada: { servicos: [{ sku: 'INS-001', quantidade: '3' }] } }, cat)).toBe(`${srv.nome} (3)`);
    expect(descricaoComercial({ tipo: 'SERVICO', entrada: { servicos: [{ sku: 'INS-001', quantidade: '1' }], descricao: 'Instalação das persianas do cliente' } }, cat)).toBe('Instalação das persianas do cliente');
  });

  it('sem serviço ou quantidade quebrada em peça dá erro', () => {
    expect(() => calcularItem({ tipo: 'SERVICO', entrada: { servicos: [] } }, [], cat)).toThrow(/pelo menos um/);
    expect(() => calcularItem({ tipo: 'SERVICO', entrada: { servicos: [{ sku: 'INS-001', quantidade: '1.5' }] } }, [], cat)).toThrow(/inteira/);
  });
});

describe('cortina motorizada com trilho Slim', () => {
  const TRILHO: Produto = {
    sku: 'TST-SLIM', nome: 'Trilho Motorizado Slim Standard (Franzida) Branco', unidade: 'PC', custoUnitario: '670', precoVendaUnitario: '1340',
    metadata: { modelo: 'FRANZIDA', vias: 1, faixas: [{ ate: 1, custo: 670 }, { ate: 2.5, custo: 814 }, { ate: 12, custo: 1758 }] },
  };
  const c2 = criarCatalogo([...PRODUTOS_SEED, TRILHO]);
  const cortina = (largura: string, extra: Record<string, unknown> = {}) => calcularItem({ tipo: 'CORTINA', entrada: {
    larguraTrilho: largura, alturaPronta: '2.60', numFolhas: 2, confeccao: 'FRANZIDO', tecido: { sku: 'TEC-001' }, trilhoMotorizado: 'TST-SLIM', ...extra,
  } }, [], c2);

  it('troca trilho, deslizantes, terminais e garras pelo trilho motorizado na faixa da largura, com controle', () => {
    const r = cortina('2.40');
    const skus = r.componentes.map((c) => c.sku);
    expect(skus).toContain('TST-SLIM');
    expect(skus).not.toEqual(expect.arrayContaining(['TRI-002']));
    expect(skus.some((s) => /^(DES|FIX)-/.test(s))).toBe(false);
    const t = r.componentes.find((c) => c.sku === 'TST-SLIM')!;
    expect([t.custoTotal.toFixed(2), t.precoTotal.toFixed(2)]).toEqual(['814.00', '1628.00']);
    expect(skus).toContain('MOT-002');
    expect(cortina('2.40', { qtdControles: 0 }).componentes.map((c) => c.sku)).not.toContain('MOT-002');
  });

  it('acima de 12 m não fabrica; modelo errado para wave é crítico', () => {
    expect(() => cortina('12.50')).toThrow(/não produz/);
    const w = cortina('2.00', { confeccao: 'WAVE' });
    expect(w.alertas.find((a) => a.codigo === 'TRILHO_MOTORIZADO_MODELO')!.severidade).toBe('CRITICO');
  });
});

describe('trilho motorizado: um produto por faixa (ATÉ x MT)', () => {
  const ates = [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10, 10.5, 11, 11.5, 12];
  const custos = [713, 777, 840, 905, 968, 1043, 1095, 1159, 1223, 1286, 1350, 1442, 1505, 1569, 1633, 1697, 1760, 1824, 1888, 1952, 2015, 2079, 2143];
  const faixasSkus = ates.map((ate, i) => ({ ate, sku: `TST-W-${i}` }));
  const PRODS: Produto[] = ates.map((ate, i) => ({
    sku: `TST-W-${i}`, nome: `TRILHO MOTORIZADO - WAVE - ATÉ ${ate.toFixed(2).replace('.', ',')} MT - BRANCO`, unidade: 'PC',
    custoUnitario: String(custos[i]), precoVendaUnitario: String(custos[i]! * 2),
    metadata: { trilho_motorizado: true, modelo: 'WAVE', cor: 'BRANCO', vias: 1, faixa_ate: ate, faixas_skus: faixasSkus },
  }));
  const c4 = criarCatalogo([...PRODUTOS_SEED, ...PRODS]);
  const trilho = (largura: string) => calcularItem({ tipo: 'CORTINA', entrada: {
    larguraTrilho: largura, alturaPronta: '2.60', numFolhas: 2, confeccao: 'WAVE', tecido: { sku: 'TEC-001' }, trilhoMotorizado: 'TST-W-0', qtdControles: 0,
  } }, [], c4).componentes.find((c) => c.sku.startsWith('TST-W-'))!;

  it('usa o produto da próxima faixa que atende a largura', () => {
    expect([trilho('4.35').sku, trilho('4.35').custoTotal.toFixed(2), trilho('4.35').precoTotal.toFixed(2)]).toEqual(['TST-W-7', '1159.00', '2318.00']);
    expect(trilho('4.01').sku).toBe('TST-W-7');
    expect(trilho('4.50').sku).toBe('TST-W-7');
    expect(trilho('4.00').sku).toBe('TST-W-6');
    expect(trilho('3.99').sku).toBe('TST-W-6');
    expect(trilho('0.80').sku).toBe('TST-W-0');
    expect(trilho('12.00').custoTotal.toFixed(2)).toBe('2143.00');
  });

  it('acima de 12 m não fabrica', () => {
    expect(() => trilho('12.01')).toThrow(/não produz/);
  });

  // Trilho Stander (franzida) do forro: custos próprios por faixa.
  const custosS = [670, 718, 766, 814, 863, 911, 959, 1007, 1056, 1103, 1152, 1227, 1276, 1324, 1372, 1420, 1469, 1517, 1565, 1613, 1662, 1709, 1758];
  const faixasS = ates.map((ate, i) => ({ ate, sku: `TST-S-${i}` }));
  const PRODS_S: Produto[] = ates.map((ate, i) => ({
    sku: `TST-S-${i}`, nome: `TRILHO MOTORIZADO - STANDER - ATÉ ${ate.toFixed(2).replace('.', ',')} MT - BRANCO`, unidade: 'PC',
    custoUnitario: String(custosS[i]), precoVendaUnitario: String(custosS[i]! * 2),
    metadata: { trilho_motorizado: true, modelo: 'FRANZIDA', cor: 'BRANCO', vias: 1, faixa_ate: ate, faixas_skus: faixasS },
  }));
  const c5 = criarCatalogo([...PRODUTOS_SEED, ...PRODS, ...PRODS_S]);
  const modelo = { nome: 'Exemplo', acessorios: [
    { sku: 'DES-002', aplica: 'SECUNDARIO' as const, regra: 'DESLIZANTE' as const },
    { sku: 'DES-001', aplica: 'PRIMARIO' as const, regra: 'DESLIZANTE' as const },
    { sku: 'DES-003', aplica: 'PRIMARIO' as const, regra: 'ENTRETELA' as const },
    { sku: 'FIX-001', aplica: 'CORTINA' as const, regra: 'TERMINAL' as const },
    { sku: 'FIX-002', aplica: 'CORTINA' as const, regra: 'GARRA' as const },
  ] };
  const base = { larguraTrilho: '2.30', alturaPronta: '2.60', numFolhas: 2, confeccao: 'WAVE', tecido: { sku: 'TEC-001' }, trilhoMotorizado: 'TST-W-0', qtdControles: 1, skus: { controle: 'MOT-002' }, modelo };
  const rodar = (extra: Record<string, unknown>) => calcularItem({ tipo: 'CORTINA', entrada: { ...base, ...extra } as never }, [], c5);

  it('1 trilho motorizado por tecido: Wave no principal + Stander no forro, cada um na faixa de 0,50 m', () => {
    const r = rodar({ forro: { sku: 'TEC-002' }, trilhoMotorizadoForro: 'TST-S-0' });
    const skus = r.componentes.map((c) => c.sku);
    expect(skus).toContain('TST-W-3'); // 2,30 m -> ATÉ 2,50 m (Wave)
    expect(skus).toContain('TST-S-3'); // 2,30 m -> ATÉ 2,50 m (Stander do forro)
    expect(r.componentes.find((c) => c.sku === 'TST-W-3')!.custoTotal.toFixed(2)).toBe('905.00');
    expect(r.componentes.find((c) => c.sku === 'TST-S-3')!.custoTotal.toFixed(2)).toBe('814.00');
    expect(skus).toContain('DES-003'); // entretela continua
    for (const fora of ['DES-001', 'DES-002', 'FIX-001', 'FIX-002']) expect(skus).not.toContain(fora); // já vêm nos trilhos
    expect(skus).toContain('MOT-002');
    expect(r.componentes.find((c) => c.sku === 'INS-013')!.quantidade.toString()).toBe('2'); // 1 instalação por trilho
    expect(r.alertas.map((a) => a.codigo)).not.toContain('FORRO_SEM_VIA');
  });

  it('sem forro: só 1 trilho', () => {
    const r = rodar({});
    expect(r.componentes.filter((c) => c.sku.startsWith('TST-')).map((c) => c.sku)).toEqual(['TST-W-3']);
    expect(r.componentes.find((c) => c.sku === 'INS-013')!.quantidade.toString()).toBe('1');
  });

  it('forro sem o 2º trilho não calcula; trilho do forro sem forro também não', () => {
    expect(() => rodar({ forro: { sku: 'TEC-002' } })).toThrow(/2 trilhos motorizados/);
    expect(() => rodar({ trilhoMotorizadoForro: 'TST-S-0' })).toThrow(/não tem tecido secundário/);
  });

  it('combinação errada vira alerta crítico: Wave no forro ou Stander no tecido Wave', () => {
    expect(rodar({ forro: { sku: 'TEC-002' }, trilhoMotorizadoForro: 'TST-W-0' }).alertas.map((a) => a.codigo)).toContain('TRILHO_MOTORIZADO_FORRO_MODELO');
    expect(rodar({ trilhoMotorizado: 'TST-S-0' }).alertas.map((a) => a.codigo)).toContain('TRILHO_MOTORIZADO_MODELO');
  });
});

describe('bandô e sanefa vendidos à parte', () => {
  const SAN_AL: Produto = { sku: 'TST-SAN-AL', nome: 'Sanefa Alumínio', unidade: 'ML', custoUnitario: '34.50', precoVendaUnitario: '69.00' };
  const SAN_PVC: Produto = { sku: 'TST-SAN-PVC', nome: 'Sanefa PVC', unidade: 'ML', custoUnitario: '28.75', precoVendaUnitario: '57.50' };
  const VERT: Produto = { sku: 'TST-VERT', nome: 'Vertical Tecido Linen', unidade: 'M2', custoUnitario: '84.53', precoVendaUnitario: '169.06',
    metadata: { enrolavel: false, bandos: ['TST-SAN-AL', 'TST-SAN-PVC'], rotulo_bando: 'Sanefa' } };
  const BOX: Produto = { sku: 'TST-BOX', nome: 'Rolo Caixa Box 70 mm', unidade: 'M2', custoUnitario: '315.65', precoVendaUnitario: '631.30',
    metadata: { bando_incluso: true } };
  const c3 = criarCatalogo([...PRODUTOS_SEED, SAN_AL, SAN_PVC, VERT, BOX]);
  const vert = (extra: Record<string, unknown>) => calcularPersiana({ ...base, sku: 'TST-VERT', medida: { tipo: 'PRODUCAO', largura: '2.00', altura: '2.00' }, acionamento: 'MANUAL', ...extra }, c3);

  it('sem marcar não soma; marcando usa a 1ª sanefa ou a escolhida', () => {
    expect(vert({}).componentes.map((c) => c.sku).filter((s) => !s.startsWith('INS'))).toEqual(['TST-VERT']);
    expect(vert({ possuiBando: true }).componentes.map((c) => c.sku)).toContain('TST-SAN-AL');
    const pvc = vert({ possuiBando: true, skuBando: 'TST-SAN-PVC' });
    expect(pvc.componentes.find((c) => c.sku === 'TST-SAN-PVC')!.custoTotal.toFixed(2)).toBe('57.50');
    expect(() => vert({ possuiBando: true, skuBando: 'ACP-001' })).toThrow(/não serve/);
    expect(descricaoComercial({ tipo: 'PERSIANA', entrada: { ...base, sku: 'TST-VERT', medida: { tipo: 'PRODUCAO', largura: '2.00', altura: '2.00' }, acionamento: 'MANUAL', possuiBando: true } }, c3))
      .toBe('Vertical Tecido Linen, c/ sanefa (2,00 m x 2,00 m)');
  });

  it('Caixa Box já vem com bandô: não soma avulso', () => {
    const r = calcularPersiana({ ...base, sku: 'TST-BOX', medida: { tipo: 'PRODUCAO', largura: '1.20', altura: '1.50' }, acionamento: 'MANUAL', possuiBando: true }, c3);
    expect(r.componentes.map((c) => c.sku).filter((s) => !s.startsWith('INS'))).toEqual(['TST-BOX']);
    expect(r.alertas.map((a) => a.codigo)).toContain('BANDO_INCLUSO');
  });
});

describe('opcionais compatíveis com o acionamento e o modelo', () => {
  const ROLO: Produto = { sku: 'TST-ROLO', nome: 'Rolo Tohu', unidade: 'M2', custoUnitario: '142.31', precoVendaUnitario: '284.62',
    metadata: { acionamentos: ['D', 'E', 'SPT'], bandos: ['TST-BD-AL', 'TST-BD-MAG'],
      adicionais: [
        { codigo: 'COMANDO_ALIVIO', rotulo: 'Comando de alívio', tipo: 'CUSTO_PECA', valor: 70.62, apenas_manual: true, automatico: { area_acima: 6 } },
        { codigo: 'MOLA_ALIVIO', rotulo: 'Mola de alívio', tipo: 'CUSTO_PECA', valor: 101.65, apenas_manual: true, automatico: { area_acima: 8 } },
        { codigo: 'SUPORTE_INTERMEDIARIO', rotulo: 'Suporte intermediário', tipo: 'CUSTO_PECA', valor: 26.75, apenas_modelos: ['SPT'], automatico: { modelos: ['SPT'] } },
        { codigo: 'SEM_BARRA', rotulo: 'Sem barra estabilizadora', tipo: 'PCT', valor: -5 },
      ] } };
  const BD_AL: Produto = { sku: 'TST-BD-AL', nome: 'Bandô alumínio', unidade: 'ML', custoUnitario: '58.85', precoVendaUnitario: '117.70' };
  const BD_MAG: Produto = { sku: 'TST-BD-MAG', nome: 'Bandô Magnus', unidade: 'ML', custoUnitario: '214', precoVendaUnitario: '428', metadata: { somente_motorizado: true } };
  const c4 = criarCatalogo([...PRODUTOS_SEED, ROLO, BD_AL, BD_MAG]);
  const rolo = (extra: Record<string, unknown>) => calcularPersiana({ ...base, sku: 'TST-ROLO', medida: { tipo: 'PRODUCAO', largura: '1.50', altura: '1.50' }, acionamento: 'MANUAL', ...extra }, c4);

  it('para marcar, só os manuais (sem barra); os da regra não aparecem', () => {
    expect(adicionaisCompativeis(ROLO, { motorizado: false }).map((a) => a.codigo)).toEqual(['SEM_BARRA']);
    expect(adicionaisCompativeis(ROLO, { motorizado: true, modelo: 'SPT' }).map((a) => a.codigo)).toEqual(['SEM_BARRA']);
    expect(bandosDoModelo(ROLO, { motorizado: false, obter: (s) => c4.obter(s) })).toEqual(['TST-BD-AL']);
    expect(bandosDoModelo(ROLO, { motorizado: true, obter: (s) => c4.obter(s) })).toEqual(['TST-BD-AL', 'TST-BD-MAG']);
  });

  it('recusa bandô que não encaixa; 1,50 x 1,50 manual não tem alerta nem opcional automático', () => {
    expect(() => rolo({ possuiBando: true, skuBando: 'TST-BD-MAG' })).toThrow(/só para persiana motorizada/);
    const r = rolo({});
    expect(r.alertas).toEqual([]);
    expect(r.componentes.find((c) => c.sku === 'TST-ROLO')!.custoTotal.toFixed(2)).toBe('320.20'); // 2,25 m² x 142,31
  });

  it('acima de 6 m² entra o comando de alívio sozinho, com custo e aviso no item', () => {
    const r = rolo({ medida: { tipo: 'PRODUCAO', largura: '2.50', altura: '2.60' } }); // 6,50 m²
    const c = r.componentes.find((x) => x.sku === 'TST-ROLO')!;
    // 6,50 x 142,31 = 925,02 + 70,62 = 995,64 ; venda 1850,03 + 141,24 = 1991,27
    expect(c.custoTotal.toFixed(2)).toBe('995.64');
    expect(c.precoTotal.toFixed(2)).toBe('1991.27');
    const aviso = r.alertas.filter((a) => a.codigo === 'ADICIONAL_AUTOMATICO');
    expect(aviso).toHaveLength(1);
    expect(aviso[0]!.mensagem).toMatch(/^Incluído automaticamente: Comando de alívio .*6,50 m², acima de 6 m²/);
    expect(r.especificacaoTecnica['adicionais']).toEqual(['Comando de alívio']);
    expect(r.alertas.map((a) => a.codigo)).not.toContain('SUGERIR_REDUTOR_PESO');
  });

  it('acima de 8 m² entram comando e mola; no motorizado nenhum dos dois', () => {
    const grande = { medida: { tipo: 'PRODUCAO', largura: '3.00', altura: '3.00' } };
    expect(rolo(grande).especificacaoTecnica['adicionais']).toEqual(['Comando de alívio', 'Mola de alívio']);
    expect(rolo(grande).alertas.filter((a) => a.codigo === 'ADICIONAL_AUTOMATICO')).toHaveLength(2);
    const mot = rolo({ ...grande, acionamento: 'MOTORIZADO' });
    expect(mot.especificacaoTecnica['adicionais']).toEqual([]);
  });

  it('modelo SPT soma o suporte intermediário sozinho, sem alerta', () => {
    const r = rolo({ modeloAcionamento: 'SPT' });
    expect(r.especificacaoTecnica['adicionais']).toEqual(['Suporte intermediário']);
    expect(r.alertas).toEqual([]);
    expect(rolo({ modeloAcionamento: 'D' }).especificacaoTecnica['adicionais']).toEqual([]);
  });

  it('orçamento antigo com comando marcado à mão: quem decide é a medida', () => {
    expect(rolo({ adicionais: ['COMANDO_ALIVIO', 'SEM_BARRA'] }).especificacaoTecnica['adicionais']).toEqual(['Sem barra estabilizadora']);
  });

  it('formato antigo sugerir_area_acima também entra sozinho', () => {
    const VELHO: Produto = { ...ROLO, sku: 'TST-ROLO-V', metadata: { adicionais: [{ codigo: 'COMANDO_ALIVIO', rotulo: 'Comando de alívio', tipo: 'CUSTO_PECA', valor: 70.62, sugerir_area_acima: 6 }] } };
    const r = calcularPersiana({ ...base, sku: 'TST-ROLO-V', medida: { tipo: 'PRODUCAO', largura: '2.50', altura: '2.60' }, acionamento: 'MANUAL' }, criarCatalogo([...PRODUTOS_SEED, VELHO]));
    expect(r.especificacaoTecnica['adicionais']).toEqual(['Comando de alívio']);
    expect(adicionaisCompativeis(VELHO, { motorizado: false })).toEqual([]);
  });
});

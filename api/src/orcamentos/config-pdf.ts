import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';
import { gerarPdf, type DadosProposta } from './proposta.js';
import { gerarPdfComEstilo, type EfeitoPdf, type LayoutPdf } from './proposta-modelos.js';

/**
 * Configuração do PDF da proposta de cada empresa (loja), tela "Configurar PDF" (Gabriel, 06/12/2026).
 * Nome, CNPJ e contatos vêm do cadastro da loja; aqui ficam só layout, cores, efeito e selo.
 */
export type ConfigPdf = { sigla: string; layout: LayoutPdf; corPrincipal: string; corDestaque: string; efeito: EfeitoPdf; corEscura?: string | null; corFundo?: string | null };
export type LojaPdf = { nome: string; cnpj: string | null; telefone: string | null; email: string | null; instagram: string | null; site?: string | null; endereco?: string | null; logo?: Buffer | null };

export async function lerConfigPdf(db: Banco, lojaId: string): Promise<{ config: ConfigPdf; loja: LojaPdf }> {
  const [loja] = (await db.execute(sql`SELECT nome, cnpj, telefone, email, instagram, site, endereco, logo_dados AS logo FROM lojas WHERE id = ${lojaId}`)).rows as LojaPdf[];
  const ler = async () => (await db.execute(sql`SELECT sigla, layout, cor_principal AS "corPrincipal", cor_destaque AS "corDestaque", efeito, cor_escura AS "corEscura", cor_fundo AS "corFundo"
    FROM config_pdf WHERE loja_id = ${lojaId}`)).rows as ConfigPdf[];
  let [c] = await ler();
  if (!c) {
    // Loja criada depois da migração 0038: nasce no layout Atual (o PDF de sempre).
    await db.execute(sql`INSERT INTO config_pdf (loja_id, sigla)
      VALUES (${lojaId}, UPPER(LEFT(REGEXP_REPLACE(SPLIT_PART(TRIM(${loja?.nome ?? ''}), ' ', 1), '[^A-Za-z0-9&]', '', 'g'), 6)))
      ON CONFLICT DO NOTHING`);
    [c] = await ler();
  }
  return {
    config: c!,
    loja: { nome: loja?.nome ?? 'Loja', cnpj: loja?.cnpj || null, telefone: loja?.telefone || null, email: loja?.email || null, instagram: loja?.instagram || null, site: loja?.site || null, endereco: loja?.endereco || null, logo: loja?.logo ? Buffer.from(loja.logo) : null },
  };
}

/** PDF da proposta com a configuração da loja do orçamento. */
export async function gerarPdfDaLoja(db: Banco, lojaId: string, dados: DadosProposta): Promise<Buffer> {
  return gerarPdfConfigurado(dados, (await lerConfigPdf(db, lojaId)).config);
}

export function gerarPdfConfigurado(dados: DadosProposta, c: ConfigPdf): Promise<Buffer> {
  // Layout Atual: exatamente o PDF de sempre.
  if (c.layout === 'ATUAL') return gerarPdf(dados);
  return gerarPdfComEstilo(dados, c);
}

/** Proposta fictícia para a prévia da tela "Configurar PDF" (a loja é trocada pela empresa escolhida). */
export function previaProposta(): DadosProposta {
  const d = (rotulo: string, valor: string) => ({ rotulo, valor });
  return {
    loja: { nome: '', cnpj: null, telefone: null, email: null, instagram: null },
    codigo: 'ORC-2026-0000', versao: 1, data: '06/12/2026', validadeAte: '21/12/2026', titulo: 'Exemplo: Apartamento 302', rascunho: false,
    cliente: { nome: 'Cliente de Exemplo', telefone: '(41) 99999-0000', endereco: 'Rua das Flores, 123, Centro, Curitiba - PR', cpfCnpj: '123.456.789-00', email: 'cliente@exemplo.com', tipoImovel: 'Residencial (Apartamento)' },
    medidasConferidas: true,
    vendedor: 'Vendedor',
    ambientes: [
      { nome: 'Sala de estar', subtotal: 'R$ 5.070,00', itens: [
        { titulo: 'Cortina Wave', medidas: '3,20 × 2,70 m (L × A)', icone: 'CORTINA', pecas: 1, valor: 'R$ 4.180,00', garantia: 'Motor 5 anos',
          detalhes: [d('Tecido', 'Linho Areia'), d('Forro', 'Blackout Branco'), d('Abertura', 'Central (2 folhas)'), d('Barra', '20 cm · Ponta Palito'), d('Acionamento', 'Motorizado'), d('Instalação', 'Inclusa')] },
        { titulo: 'Persiana Rolo Blackout', medidas: '1,60 × 1,40 m (L × A)', icone: 'ROLO', pecas: 1, valor: 'R$ 890,00', garantia: '2 anos',
          detalhes: [d('Acionamento', 'Manual · comando à direita'), d('Fixação', 'No teto'), d('Acabamento', 'Bandô'), d('Instalação', 'Inclusa')] },
      ] },
      { nome: 'Quarto casal', subtotal: 'R$ 5.110,00', itens: [
        { titulo: 'Persiana Double Vision', medidas: '2,10 × 1,80 m (L × A)', icone: 'ROLO', pecas: 1, valor: 'R$ 2.350,00', garantia: '2 anos; motor 5 anos',
          detalhes: [d('Acionamento', 'Motorizado'), d('Fixação', 'Na parede'), d('Instalação', 'Inclusa')] },
        { titulo: 'Cortina Prega macho', medidas: '2,40 × 2,60 m (L × A)', icone: 'CORTINA', pecas: 1, valor: 'R$ 2.760,00', garantia: '',
          detalhes: [d('Tecido', 'Veludo Grafite'), d('Abertura', 'Lateral (1 folha)'), d('Barra', '20 cm'), d('Instalação', 'Inclusa')] },
      ] },
      { nome: 'Escritório', subtotal: 'R$ 1.820,00', itens: [
        { titulo: 'Persiana Horizontal Alumínio 25 mm', medidas: '1,20 × 1,50 m (L × A)', icone: 'HORIZONTAL', pecas: 1, valor: 'R$ 640,00', garantia: '12 meses',
          detalhes: [d('Acionamento', 'Manual · comando à esquerda'), d('Fixação', 'Na parede'), d('Instalação', 'Inclusa')] },
        { titulo: 'Persiana Vertical Tecido', medidas: '2,00 × 2,20 m (L × A)', icone: 'VERTICAL', pecas: 1, valor: 'R$ 1.180,00', garantia: '12 meses',
          detalhes: [d('Acionamento', 'Manual · comando à direita'), d('Fixação', 'No teto'), d('Instalação', 'Inclusa')] },
      ] },
    ],
    subtotal: 'R$ 12.000,00', desconto: '- R$ 600,00', acrescimo: null, total: 'R$ 11.400,00',
    condicoesPagamento: '',
    linhasPagamento: [
      'PIX à vista: R$ 11.400,00 (desconto de R$ 600,00)',
      'Débito à vista: R$ 12.000,00',
      'Crédito: até 4x sem juros de R$ 3.000,00',
      'Crédito: 12x de R$ 1.142,40',
    ],
    prazoEntrega: '12 dias úteis (sem contar sábado e domingo) após a confirmação do pedido e da medição.',
    garantia: 'Contra defeitos de fabricação e instalação, no prazo indicado para cada item abaixo.',
    observacoes: null, avisoConferencia: true,
  };
}

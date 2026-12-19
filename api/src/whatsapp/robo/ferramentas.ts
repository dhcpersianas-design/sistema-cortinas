import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Banco } from '../../db/conexao.js';
import type { ConfigWhatsapp } from '../../config.js';
import { corpoCriar, criarCliente } from '../../clientes/servico.js';
import { atualizarPermissoesCargoSeVelho } from '../../auth/permissoes-cargo.js';
import type { UsuarioSessao } from '../../auth/sessao.js';
import { condicoes as esquemaCondicoes } from '../../orcamentos/esquemas.js';
import { auditar, salvarDocumento } from '../../orcamentos/servico.js';
import { condicoesDoDocumento, exigirRascunho, itensDoDocumento, lerNoEscopo } from '../../integracao/servico.js';
import { acharClientePorTelefone, registrarAcao } from '../servico.js';
import type { FerramentaClaude } from './claude.js';
import { medidaEstranha } from './filtro.js';
import { MODELOS } from '../links/chaves.js';
import { MOMENTOS, type DecisaoLink } from '../links/montar.js';

/**
 * Ferramentas do robô (Gabriel, 18/12/2026). Só o que o Manual permite:
 *  - registrar_ficha: guarda o que o cliente disse, do jeito que disse (log da conversa);
 *  - criar_cliente_e_rascunho: cliente + orçamento em RASCUNHO e VAZIO (sem item, sem preço), pelo MESMO serviço da tela, em nome do usuário
 *    Atendente - Nível 1 do robô. Nunca o token da Gabrielly, nunca o Presidente;
 *  - chamar_gabriel / encerrar_conversa: efeitos aplicados pelo robô depois de enviar a última frase ao cliente.
 * Manual v2 (18/12/2026): bairro e endereço não fazem parte da coleta (só se o cliente quiser visita); o rascunho sai com nome,
 * o que quer resolver, ambiente e medida ou foto (o nome pode vir do perfil do WhatsApp); para o cliente, ninguém da equipe é citado.
 * NÃO existe ferramenta de preço, desconto, proposta, PDF, link de pagamento, financeiro, custo, agenda (escrita) nem outra empresa.
 */
export const MOTIVOS_HANDOFF = [
  'PRECO', 'DESCONTO', 'FECHAMENTO', 'RECLAMACAO', 'PEDIDO_HUMANO', 'MEDIDA_ESTRANHA', 'OBRA_GRANDE', 'MOTORIZACAO', 'FORA_DO_MANUAL',
  'MAL_ENTENDIDO', 'CLIENTE_ANTIGO', 'FOTO_CONFUSA', 'FOTOS_NOSSAS', 'AUDIO', 'FILTRO_DE_SAIDA', 'LIMITE_DE_CHAMADAS', 'FALHA_TECNICA', 'PROPOSTA_ROBO', 'OUTRO',
] as const;
export type MotivoHandoff = (typeof MOTIVOS_HANDOFF)[number];
export const ROTULO_MOTIVO: Record<MotivoHandoff, string> = {
  PRECO: 'pediu preço', DESCONTO: 'pediu desconto', FECHAMENTO: 'quer fechar', RECLAMACAO: 'reclamação ou garantia', PEDIDO_HUMANO: 'pediu para falar com uma pessoa',
  MEDIDA_ESTRANHA: 'medida estranha', OBRA_GRANDE: 'obra grande ou projeto', MOTORIZACAO: 'dúvida de motorização', FORA_DO_MANUAL: 'assunto fora do manual',
  MAL_ENTENDIDO: 'três mal-entendidos seguidos', CLIENTE_ANTIGO: 'cliente com pedido em andamento', FOTO_CONFUSA: 'foto que o robô não entendeu', FOTOS_NOSSAS: 'pediu fotos ou referências da DHC', AUDIO: 'áudio',
  FILTRO_DE_SAIDA: 'resposta do robô bloqueada pelo filtro', LIMITE_DE_CHAMADAS: 'limite de chamadas da conversa', FALHA_TECNICA: 'falha técnica repetida',
  PROPOSTA_ROBO: 'proposta do robô precisa de atenção', OUTRO: 'outro motivo',
};

export interface ContextoFerramentas {
  db: Banco; cfg: ConfigWhatsapp; lojaId: string; conversaId: string; telefone: string; nomePerfil: string | null; clienteId: string | null;
  handoff: { motivo: MotivoHandoff; resumo: string } | null;
  encerrar: { motivo: string } | null;
}

export const FERRAMENTAS: FerramentaClaude[] = [
  {
    name: 'registrar_ficha',
    description: 'Guarda os dados que o cliente informou, exatamente como ele disse. Chame sempre que o cliente trouxer dado novo ou corrigir um dado. Só envie os campos que mudaram. Nunca invente nem chute valor: o que não se sabe fica de fora ou INDEFINIDO.',
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        nome: { type: 'string', description: 'Nome que o cliente informou, ou o nome do perfil do WhatsApp quando for nome de pessoa.' },
        bairro: { type: 'string', description: 'Só se o cliente informar ou quiser visita. Nunca pergunte na coleta.' },
        cidade: { type: 'string' },
        endereco: { type: 'string', description: 'Só se o cliente aceitou a visita: endereço como ele passou.' },
        produto: { type: 'string', enum: ['CORTINA', 'PERSIANA', 'AMBOS', 'INDEFINIDO'] },
        ambiente: { type: 'string', description: 'Ex.: sala, quarto, sacada.' },
        objetivo: { type: 'string', description: 'O que ele quer resolver: sol, privacidade, escuro, estética...' },
        medidas_texto: { type: 'string', description: 'Medidas exatamente como o cliente passou, com a unidade dele. Se não souber: "indefinida".' },
        largura_m: { type: 'number', description: 'Largura em metros, SÓ para conferir se faz sentido (converta de cm para m). Opcional.' },
        altura_m: { type: 'number', description: 'Altura em metros, SÓ para conferir se faz sentido. Opcional.' },
        modelo_tecido_cor: { type: 'string', description: 'O que o cliente disse querer, ou "indefinido".' },
        acionamento: { type: 'string', enum: ['MANUAL', 'MOTORIZADO', 'INDEFINIDO'] },
        ponto_eletrico: { type: 'string', enum: ['SIM', 'NAO', 'NAO_SABE'], description: 'Só para motorizado.' },
        preferencia_visita: { type: 'string', description: 'Dia e período que o cliente prefere. Não é confirmação.' },
        observacoes: { type: 'string' },
      },
    },
  },
  {
    name: 'criar_cliente_e_rascunho',
    description: 'Cria o cliente (se ainda não existe) e um orçamento em RASCUNHO vazio com a ficha para a equipe revisar. Use quando já houver nome, o que a pessoa quer resolver, ambiente e medida aproximada ou foto. O que faltar fica indefinido. Se já criou, atualiza a ficha no rascunho. Não envia nada ao cliente.',
    input_schema: { type: 'object', additionalProperties: false, properties: {} },
  },
  {
    name: 'chamar_gabriel',
    description: 'Chama internamente (passa a conversa para a equipe) e pausa o robô. Depois de chamar, escreva ao cliente uma frase natural, como "Já te retorno por aqui com isso.", sem citar nome de ninguém.',
    input_schema: {
      type: 'object', additionalProperties: false, required: ['motivo', 'resumo'],
      properties: {
        motivo: { type: 'string', enum: MOTIVOS_HANDOFF.filter((m) => !['FILTRO_DE_SAIDA', 'LIMITE_DE_CHAMADAS', 'FALHA_TECNICA'].includes(m)) },
        resumo: { type: 'string', description: 'Duas linhas: quem é, o que quer, o que já foi coletado e o que falta.' },
      },
    },
  },
  {
    name: 'encerrar_conversa',
    description: 'Encerra o atendimento quando o cliente pede para parar. Agradeça em uma frase e não continue vendendo.',
    input_schema: { type: 'object', additionalProperties: false, required: ['motivo'], properties: { motivo: { type: 'string' } } },
  },
];

/**
 * mostrar_site (Gabriel, 19/12/2026): a IA só decide, em estrutura, que cabe mostrar o site (motivo, chaves de modelo e frase curta).
 * Quem busca o endereço, valida, monta o cartão e envia é o código (links/envio.ts). É TERMINAL: não há nova chamada ao modelo depois dela.
 * Só é oferecida quando o recurso vale para o ambiente da conversa (recursoAtivoPara). O Instagram não é chave aqui: o código o acrescenta.
 */
export const CHAVES_MOSTRAR_SITE = [...MODELOS.map((m) => m.chave), 'PORTFOLIO', 'CORTINAS', 'PERSIANAS', 'SITE'] as const;

export const FERRAMENTA_MOSTRAR_SITE: FerramentaClaude = {
  name: 'mostrar_site',
  description: 'Mostra ao cliente o site da DHC (cartão com foto e botão) quando ele pede fotos, tem dúvida entre modelos, hesita depois da sua indicação, diz que vai pensar ou pede o Instagram. Você nunca escreve endereço: o sistema coloca. Esta chamada fecha a sua resposta, então não escreva texto final junto. Cada frase: até 180 caracteres, sem endereço, sem pergunta, sem citar o ambiente do cliente e sem dizer que é parecido.',
  input_schema: {
    type: 'object', additionalProperties: false, required: ['motivo', 'itens', 'resposta_sem_link'],
    properties: {
      motivo: { type: 'string', enum: [...MOMENTOS], description: 'PEDIU_FOTO: o cliente pediu fotos ou o site. DUVIDA: dúvida entre modelos. HESITOU: hesitou depois da sua indicação. VOU_PENSAR: "vou pensar" ou encerramento sem fechamento. PEDIU_REDE: pediu o Instagram.' },
      itens: {
        type: 'array', maxItems: 6,
        description: 'Os modelos, na ordem em que o cliente os citou. Até 3 modelos saem um link de cada; mais de 3 vira um link geral. Sem modelo, deixe vazio. No VOU_PENSAR, só o modelo definido.',
        items: {
          type: 'object', additionalProperties: false, required: ['chave'],
          properties: {
            chave: { type: 'string', enum: [...CHAVES_MOSTRAR_SITE] },
            frase: { type: 'string', description: 'Frase curta que acompanha o link, por exemplo "Olha ela instalada:". Sem endereço, sem pergunta, sem nomear o ambiente.' },
          },
        },
      },
      pergunta: { type: 'string', description: 'A próxima pergunta da coleta, uma só. Não pergunte nada novo sobre o site. Deixe fora se não falta dado.' },
      resposta_sem_link: { type: 'string', description: 'O que você diria ao cliente se o sistema não puder enviar o link agora: uma ou duas frases, sem endereço, sem preço, já seguindo a coleta.' },
    },
  },
};

const esquemaDecisaoSite = z.object({
  motivo: z.enum(MOMENTOS as unknown as [string, ...string[]]),
  itens: z.array(z.object({ chave: z.string().max(40), frase: z.string().max(600).nullish() })).max(6).default([]),
  pergunta: z.string().max(600).nullish(),
  resposta_sem_link: z.string().trim().min(1).max(600),
});

/** Valida a entrada da ferramenta. Chave fora da lista é descartada pelo montarEnvio; entrada torta devolve null. */
export function lerDecisaoSite(entrada: unknown): DecisaoLink | null {
  const p = esquemaDecisaoSite.safeParse(entrada);
  if (!p.success) return null;
  return { motivo: p.data.motivo as DecisaoLink['motivo'], itens: p.data.itens, pergunta: p.data.pergunta ?? null, resposta_sem_link: p.data.resposta_sem_link };
}

/** Ferramentas oferecidas à conversa: mostrar_site só quando o recurso vale para o ambiente dela. */
export const ferramentasDaConversa = (recursoAtivo: boolean): FerramentaClaude[] => (recursoAtivo ? [...FERRAMENTAS, FERRAMENTA_MOSTRAR_SITE] : FERRAMENTAS);

// ───────────────────────── ficha ─────────────────────────

const txt = z.string().trim().max(300).nullish();
export const esquemaFicha = z.object({
  nome: txt, bairro: txt, cidade: txt, endereco: txt,
  produto: z.enum(['CORTINA', 'PERSIANA', 'AMBOS', 'INDEFINIDO']).nullish(), ambiente: txt, objetivo: txt, medidas_texto: txt,
  largura_m: z.number().positive().max(1000).nullish(), altura_m: z.number().positive().max(1000).nullish(),
  modelo_tecido_cor: txt, acionamento: z.enum(['MANUAL', 'MOTORIZADO', 'INDEFINIDO']).nullish(),
  ponto_eletrico: z.enum(['SIM', 'NAO', 'NAO_SABE']).nullish(), preferencia_visita: txt, observacoes: txt,
});
export type Ficha = Partial<Record<keyof z.infer<typeof esquemaFicha>, string | number>>;

export async function lerFicha(db: Banco, lojaId: string, conversaId: string): Promise<Ficha> {
  const { rows } = await db.execute(sql`SELECT detalhe FROM wa_acoes_robo WHERE loja_id = ${lojaId} AND conversa_id = ${conversaId} AND tipo = 'FICHA' ORDER BY criado_em, id`);
  const f: Ficha = {};
  for (const r of rows as { detalhe: Ficha }[]) Object.assign(f, r.detalhe);
  return f;
}

export async function contarFotos(db: Banco, conversaId: string): Promise<number> {
  const { rows } = await db.execute(sql`SELECT COUNT(*)::int AS n FROM wa_mensagens WHERE conversa_id = ${conversaId} AND direcao = 'ENTRADA' AND tipo = 'image'`);
  return Number((rows[0] as { n: number }).n);
}

async function faltando(c: ContextoFerramentas, f: Ficha): Promise<string[]> {
  const falta: string[] = [];
  if (!f.nome && !c.nomePerfil) falta.push('nome');
  if (!f.objetivo) falta.push('o que quer resolver');
  if (!f.ambiente) falta.push('ambiente');
  if (!f.medidas_texto && (await contarFotos(c.db, c.conversaId)) === 0) falta.push('medida aproximada ou foto');
  return falta;
}

async function registrarFicha(c: ContextoFerramentas, entrada: unknown) {
  const p = esquemaFicha.safeParse(entrada);
  if (!p.success) return { ok: false, erro: 'Dados inválidos na ficha.' };
  const novos: Ficha = {};
  for (const [k, v] of Object.entries(p.data)) if (v !== null && v !== undefined && v !== '') (novos as Record<string, unknown>)[k] = v;
  const atual = await lerFicha(c.db, c.lojaId, c.conversaId);
  const produto = String(novos.produto ?? atual.produto ?? 'INDEFINIDO');
  let aviso: string | undefined;
  const estranhas = medidaEstranha(produto, novos.largura_m as number | undefined, novos.altura_m as number | undefined);
  if (estranhas.length) {
    // A medida estranha NÃO entra na ficha como número; o texto do cliente fica. Persistindo (2ª vez), chama o Gabriel.
    const soLargura = estranhas.every((e) => e === 'largura');
    await registrarAcao(c.db, { lojaId: c.lojaId, conversaId: c.conversaId, clienteId: c.clienteId, tipo: 'MEDIDA_ESTRANHA', detalhe: { campos: estranhas } });
    const { rows } = await c.db.execute(sql`SELECT COUNT(*)::int AS n FROM wa_acoes_robo WHERE conversa_id = ${c.conversaId} AND tipo = 'MEDIDA_ESTRANHA'`);
    const vezes = Number((rows[0] as { n: number }).n);
    if (soLargura) {
      // Largura nunca chama o Gabriel (19/12/2026): 1ª vez o número fica fora da ficha e o robô confirma; se o cliente mantiver, entra como veio e o atendimento segue.
      if (vezes >= 2) aviso = 'MEDIDA_CONFIRMADA: o cliente manteve a largura; ela foi registrada como veio. Siga o atendimento normalmente, sem chamar ninguém.';
      else { delete novos.largura_m; delete novos.altura_m; aviso = 'MEDIDA_ESTRANHA: confirme com delicadeza se a largura está certa e siga o atendimento. Se o cliente mantiver, registre de novo; ela entra como veio e você continua normalmente.'; }
    } else if (vezes >= 2) {
      delete novos.largura_m; delete novos.altura_m;
      c.handoff = { motivo: 'MEDIDA_ESTRANHA', resumo: 'O cliente manteve uma medida fora do normal (' + estranhas.join(', ') + '). Confirmar com ele.' };
      aviso = 'MEDIDA_ESTRANHA_PERSISTIU: a equipe já foi chamada. Diga ao cliente, em uma frase natural e sem citar nome, que retorna por ali.';
    } else {
      delete novos.largura_m; delete novos.altura_m;
      aviso = 'MEDIDA_ESTRANHA: confirme com delicadeza se a medida está certa. Se o cliente mantiver, registre de novo; aí a equipe é chamada.';
    }
  }
  const diff: Ficha = {};
  for (const [k, v] of Object.entries(novos)) if ((atual as Record<string, unknown>)[k] !== v) (diff as Record<string, unknown>)[k] = v;
  if (Object.keys(diff).length) await registrarAcao(c.db, { lojaId: c.lojaId, conversaId: c.conversaId, clienteId: c.clienteId, tipo: 'FICHA', detalhe: diff });
  const ficha = { ...atual, ...diff };
  return { ok: true, ...(aviso ? { aviso } : {}), ficha, falta_para_rascunho: await faltando(c, ficha) };
}

// ───────────────────────── cliente e rascunho ─────────────────────────

/** Usuário do robô: precisa ser Atendente - Nível 1, ativo e da MESMA empresa da conversa. Qualquer outro cargo é recusado. */
export async function usuarioDoRobo(c: Pick<ContextoFerramentas, 'db' | 'cfg' | 'lojaId'>): Promise<UsuarioSessao | null> {
  const id = c.cfg.usuarioRoboId;
  if (!id || !z.uuid().safeParse(id).success) return null;
  const { rows } = await c.db.execute(sql`SELECT id, loja_id AS "lojaId", nome, email, perfil, desconto_max_pct AS "descontoMaxPct"
    FROM usuarios WHERE id = ${id} AND ativo AND loja_id = ${c.lojaId} AND perfil = 'ATENDENTE'`);
  const u = rows[0] as { id: string; lojaId: string; nome: string; email: string; perfil: 'ATENDENTE'; descontoMaxPct: string | null } | undefined;
  if (!u) return null;
  await atualizarPermissoesCargoSeVelho(c.db);
  return { id: u.id, lojaId: u.lojaId, lojaOrigemId: u.lojaId, nome: u.nome, email: u.email, perfil: u.perfil, podeVerCustos: false, descontoMaxPct: u.descontoMaxPct,
    lerAvisosFinanceiros: false, deveTrocarSenha: false };
}

function textoInterno(f: Ficha, fotos: number, manual: string): string {
  const l = (r: string, v: unknown) => `${r}: ${v === undefined || v === null || v === '' ? 'indefinido' : v}`;
  return [
    `Atendimento WhatsApp pelo robô (manual ${manual}). Rascunho vazio para o Gabriel revisar: nada foi enviado ao cliente, nenhum preço foi dito.`,
    l('Produto', f.produto), l('Ambiente', f.ambiente), l('Objetivo', f.objetivo), l('Bairro', f.bairro), l('Cidade', f.cidade), l('Endereço (só se quis visita)', f.endereco),
    l('Medidas (como o cliente informou)', f.medidas_texto), l('Fotos na conversa', fotos),
    l('Modelo/tecido/cor desejado', f.modelo_tecido_cor), l('Acionamento', f.acionamento),
    ...(f.acionamento === 'MOTORIZADO' ? [l('Ponto elétrico perto da janela', f.ponto_eletrico), ...(f.ponto_eletrico === 'NAO' ? ['ATENÇÃO: motorizada sem ponto elétrico.'] : [])] : []),
    l('Preferência de visita (não confirmada)', f.preferencia_visita), l('Observações', f.observacoes),
  ].join('\n').slice(0, 4000);
}

async function criarClienteERascunho(c: ContextoFerramentas, manual: string) {
  const u = await usuarioDoRobo(c);
  if (!u) return { ok: false, codigo: 'ERP_INDISPONIVEL', instrucao: 'Não consigo gravar no sistema agora. Siga o atendimento e, ao concluir a coleta, chame internamente.' };
  const ficha = await lerFicha(c.db, c.lojaId, c.conversaId);
  const falta = await faltando(c, ficha);
  if (falta.length) return { ok: false, codigo: 'FALTAM_DADOS', falta };
  const fotos = await contarFotos(c.db, c.conversaId);

  let clienteId = c.clienteId;
  let criado = false;
  if (!clienteId) {
    const corpo = corpoCriar.safeParse({
      nomeCompleto: String(ficha.nome ?? c.nomePerfil), telefoneWhatsapp: `+${c.telefone}`,
      bairro: ficha.bairro ? String(ficha.bairro) : undefined, cidade: ficha.cidade ? String(ficha.cidade) : undefined,
      origemLead: 'WhatsApp (robô)', observacoes: 'Cadastro criado pelo robô de atendimento do WhatsApp. Conferir os dados.',
    });
    if (!corpo.success) return { ok: false, codigo: 'DADOS_INVALIDOS', instrucao: 'O nome ou o telefone não passaram na validação do cadastro. Pergunte uma vez como a pessoa se chama ou chame internamente.' };
    const r = await criarCliente(c.db, u, corpo.data);
    if (r.status === 409) {
      // Telefone já cadastrado (talvez de outro vendedor): usa o cadastro que existe, sem duplicar, e grava o rascunho nele. Nada é dito ao cliente.
      const existente = await acharClientePorTelefone(c.db, c.lojaId, c.telefone);
      if (!existente) {
        c.handoff = { motivo: 'CLIENTE_ANTIGO', resumo: 'Telefone já tem cadastro no sistema com outro responsável. Conferir antes de seguir.' };
        return { ok: false, codigo: 'CADASTRO_EXISTENTE', instrucao: 'A equipe já foi chamada; não diga ao cliente que ele já é cadastrado nem cite nome de ninguém.' };
      }
      clienteId = existente;
      await registrarAcao(c.db, { lojaId: c.lojaId, conversaId: c.conversaId, clienteId, tipo: 'CLIENTE_EXISTENTE_USADO', usuarioId: u.id });
    } else if (r.status >= 400) {
      return { ok: false, codigo: 'DADOS_INVALIDOS', instrucao: 'Não consegui gravar o cadastro agora. Siga o atendimento e chame internamente ao concluir a coleta.' };
    } else {
      clienteId = String(((r.corpo.cliente as { id: string }) ?? { id: '' }).id);
      criado = true;
    }
    await c.db.execute(sql`UPDATE wa_conversas SET cliente_id = ${clienteId} WHERE id = ${c.conversaId} AND loja_id = ${c.lojaId}`);
    await c.db.execute(sql`UPDATE wa_acoes_robo SET cliente_id = ${clienteId} WHERE conversa_id = ${c.conversaId} AND cliente_id IS NULL`);
    c.clienteId = clienteId;
    if (criado) await registrarAcao(c.db, { lojaId: c.lojaId, conversaId: c.conversaId, clienteId, tipo: 'CLIENTE_CRIADO', usuarioId: u.id });
  }

  const obs = textoInterno(ficha, fotos, manual);
  const { rows: prev } = await c.db.execute(sql`SELECT detalhe->>'orcamentoId' AS id FROM wa_acoes_robo WHERE conversa_id = ${c.conversaId} AND tipo = 'RASCUNHO_CRIADO' ORDER BY criado_em DESC LIMIT 1`);
  const idAnterior = (prev[0] as { id: string } | undefined)?.id;
  const produto = ficha.produto === 'AMBOS' ? 'cortina e persiana' : ficha.produto && ficha.produto !== 'INDEFINIDO' ? String(ficha.produto).toLowerCase() : 'cortina ou persiana';
  const titulo = `WhatsApp: ${produto} ${String(ficha.ambiente)}`.slice(0, 120);
  try {
    if (idAnterior) {
      const doc = await lerNoEscopo(c.db, u, idAnterior);
      exigirRascunho(doc);
      const cond = { ...condicoesDoDocumento(u, doc), observacoesInternas: obs };
      await salvarDocumento(c.db, u, doc.c.id, { clienteId: doc.c.clienteId, titulo: doc.c.titulo, condicoes: esquemaCondicoes.parse(cond), itens: itensDoDocumento(doc), atualizarPrecos: false, offline: false }, { clienteQualquer: true });
      await registrarAcao(c.db, { lojaId: c.lojaId, conversaId: c.conversaId, clienteId, tipo: 'RASCUNHO_ATUALIZADO', usuarioId: u.id, detalhe: { orcamentoId: idAnterior } });
      return { ok: true, cliente_criado: false, rascunho: 'atualizado' };
    }
    const id = randomUUID();
    await salvarDocumento(c.db, u, id, { clienteId: clienteId!, titulo, condicoes: esquemaCondicoes.parse({ observacoesInternas: obs }), itens: [], atualizarPrecos: false, offline: false }, { clienteQualquer: true });
    await auditar(c.db, id, u.id, [{ acao: 'CRIADO_ROBO_WHATSAPP', descricao: 'Rascunho criado pelo robô de atendimento do WhatsApp (vazio, sem preço).', detalhes: { origem: 'WHATSAPP_ROBO' } }]);
    await registrarAcao(c.db, { lojaId: c.lojaId, conversaId: c.conversaId, clienteId, tipo: 'RASCUNHO_CRIADO', usuarioId: u.id, detalhe: { orcamentoId: id } });
    return { ok: true, cliente_criado: criado, rascunho: 'criado' };
  } catch (e) {
    await registrarAcao(c.db, { lojaId: c.lojaId, conversaId: c.conversaId, clienteId, tipo: 'RASCUNHO_FALHOU', usuarioId: u.id, detalhe: { motivo: e instanceof Error ? e.message.slice(0, 200) : 'erro' } });
    return { ok: false, codigo: 'RASCUNHO_NAO_GRAVADO', instrucao: 'Não consegui gravar o rascunho. Siga o atendimento e chame internamente ao concluir a coleta.' };
  }
}

// ───────────────────────── execução ─────────────────────────

/** Executa uma ferramenta pedida pelo Claude. Sempre devolve um texto JSON curto (nunca stack, nunca segredo). */
export async function executarFerramenta(c: ContextoFerramentas, nome: string, entrada: Record<string, unknown>, manual: string): Promise<{ texto: string; erro: boolean }> {
  try {
    let r: object;
    if (nome === 'registrar_ficha') r = await registrarFicha(c, entrada);
    else if (nome === 'criar_cliente_e_rascunho') r = await criarClienteERascunho(c, manual);
    else if (nome === 'chamar_gabriel') {
      const m = z.object({ motivo: z.enum(MOTIVOS_HANDOFF), resumo: z.string().trim().min(1).max(600) }).safeParse(entrada);
      if (!m.success) r = { ok: false, erro: 'Informe o motivo e um resumo de duas linhas.' };
      else { c.handoff = { motivo: m.data.motivo, resumo: m.data.resumo }; r = { ok: true, instrucao: 'Equipe chamada. Escreva ao cliente uma frase natural, como "Já te retorno por aqui com isso.", sem citar nome de ninguém.' }; }
    } else if (nome === 'encerrar_conversa') {
      const m = z.object({ motivo: z.string().trim().min(1).max(200) }).safeParse(entrada);
      c.encerrar = { motivo: m.success ? m.data.motivo : 'Cliente pediu para parar' };
      r = { ok: true, instrucao: 'Atendimento encerrado. Agradeça em uma frase.' };
    } else return { texto: JSON.stringify({ ok: false, erro: 'Ferramenta desconhecida.' }), erro: true };
    return { texto: JSON.stringify(r), erro: (r as { ok?: boolean }).ok === false };
  } catch {
    return { texto: JSON.stringify({ ok: false, erro: 'Falha interna ao executar a ferramenta.' }), erro: true };
  }
}

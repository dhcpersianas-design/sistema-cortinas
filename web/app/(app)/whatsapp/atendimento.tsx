'use client';
import { useCallback, useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { classeSelect, classeTextarea, Mensagens } from '@/components/cadastro/campos';
import { CabecalhoPagina, CampoBusca, Numero, Painel, Pilulas, Vazio } from '@/components/pagina';
import { api } from '@/lib/cliente';
import { dataHoraBR } from '../pedidos/formato';
import { LinksSite, RelatorioLinks } from './links';
import { PropostasRobo } from './propostas-robo';

type Config = {
  modo: 'TESTE' | 'SOMBRA' | 'AUTOMATICO'; pausaGeral: boolean; pausaMotivo: string | null; horaInicio: number; horaFim: number; tetoMensalBrl: string; cambioUsdBrl: string;
  modeloIa: string; precoEntradaUsd: string; precoSaidaUsd: string; precoCacheUsd: string;
  modoPropostaRobo: 'DESLIGADO' | 'TESTE' | 'SOMBRA' | 'AUTOMATICO';
};
type Uso = { mes: string; iaBrl: string; metaBrl: string; tetoBrl: string; percentual: number; alertaEm80: boolean; tetoEstourado: boolean; chamadasIa: number; conversasNoMes: number; custoPorConversaBrl: string | null };
type Servidor = { chaveIa: boolean; usuarioRobo: boolean; token: boolean; appSecret: boolean; verifyToken: boolean; phoneNumberId: boolean; lojaConfigurada: boolean; caminhoWebhook: string };
type Painel = { config: Config; uso: Uso; servidor: Servidor; manual?: { versaoEmVigor: string } };
type Conversa = {
  id: string; telefone: string; nomePerfil: string | null; cliente: string | null; status: string; pausadaAte: string | null; pausaMotivo: string | null; naoLidas: number;
  ultimaMsgEm: string | null; janelaAberta: boolean; previa: string | null; previaDirecao: string | null; semResposta: boolean;
};
type Msg = { id: string; direcao: 'ENTRADA' | 'SAIDA'; origem: string; tipo: string; texto: string | null; midiaTipo: string | null; midiaStatus: string | null; temMidia: boolean; statusEntrega: string; erro: string | null; usuario: string | null; criadoEm: string; linkUrl?: string | null; linkChave?: string | null };
type Acao = { id: string; tipo: string; detalhe: Record<string, unknown>; conversaId: string | null; cliente: string | null; telefone: string | null; usuario: string | null; criadoEm: string };

const MODO: Record<string, string> = { TESTE: 'Teste (número de teste)', SOMBRA: 'Sombra (robô sugere, você aprova)', AUTOMATICO: 'Automático com travas' };
const MODO_PROPOSTA: Record<string, string> = { DESLIGADO: 'Desligado', TESTE: 'Teste (número de teste)', SOMBRA: 'Sombra (fase 2)', AUTOMATICO: 'Automático (fase 3)' };
const STATUS: Record<string, { texto: string; cor: string }> = {
  ROBO: { texto: 'Robô', cor: 'border-emerald-500/50 text-emerald-700 dark:text-emerald-400' },
  PAUSADA: { texto: 'Pausada', cor: 'border-amber-500/50 text-amber-700 dark:text-amber-400' },
  AGUARDANDO_GABRIEL: { texto: 'Aguardando você', cor: 'border-red-500/50 text-red-700 dark:text-red-400' },
  AGUARDANDO_APROVACAO: { texto: 'Aguardando aprovação', cor: 'border-sky-500/50 text-sky-700 dark:text-sky-400' },
  ENCERRADA: { texto: 'Encerrada', cor: 'text-muted-foreground' },
};
const ROTULO_MOTIVO: Record<string, string> = {
  PRECO: 'pediu preço', DESCONTO: 'pediu desconto', FECHAMENTO: 'quer fechar', RECLAMACAO: 'reclamação ou garantia', PEDIDO_HUMANO: 'pediu para falar com uma pessoa',
  MEDIDA_ESTRANHA: 'medida estranha', OBRA_GRANDE: 'obra grande ou projeto', MOTORIZACAO: 'dúvida de motorização', FORA_DO_MANUAL: 'assunto fora do manual',
  MAL_ENTENDIDO: 'três mal-entendidos seguidos', CLIENTE_ANTIGO: 'cliente com pedido em andamento', FOTO_CONFUSA: 'foto que o robô não entendeu', FOTOS_NOSSAS: 'pediu fotos ou referências da DHC',
  AUDIO: 'áudio', FILTRO_DE_SAIDA: 'resposta do robô bloqueada pelo filtro', LIMITE_DE_CHAMADAS: 'limite de chamadas da conversa', FALHA_TECNICA: 'falha técnica repetida', OUTRO: 'outro motivo',
};
const TIPO_MSG: Record<string, string> = { saudacao: 'saudação', coleta: 'coleta', foto: 'foto', explicacao: 'explicação', fechamento: 'fechamento', aviso: 'aviso' };
function motivoDe(a: Acao): string | null {
  if (a.tipo === 'TAMANHO_MSG') {
    const d = a.detalhe as { tipo?: string; antes?: number; depois?: number; reescreveu?: boolean; aceita?: boolean | null; motivoDescarte?: string | null; acimaDoMaximo?: boolean; custoReescritaBrl?: number };
    const partes = [`${TIPO_MSG[d.tipo ?? ''] ?? d.tipo}`, d.reescreveu ? `${d.antes} → ${d.depois} caracteres` : `${d.depois} caracteres`];
    if (d.reescreveu) partes.push(d.aceita ? 'reescrita aceita' : `reescrita descartada${d.motivoDescarte ? ` (${d.motivoDescarte})` : ''}`, `custo R$ ${Number(d.custoReescritaBrl ?? 0).toFixed(4).replace('.', ',')}`);
    if (d.acimaDoMaximo) partes.push('ACIMA DO MÁXIMO');
    return partes.join(', ');
  }
  const codigo = (a.detalhe?.motivo ?? a.detalhe?.gatilho) as string | undefined;
  return codigo ? (ROTULO_MOTIVO[codigo] ?? codigo) : null;
}

const ACAO: Record<string, string> = {
  MSG_RECEBIDA: 'Mensagem recebida', MSG_ENVIADA: 'Mensagem enviada', ENVIO_FALHOU: 'Envio falhou', PAUSA_GERAL: 'Pausa geral ligada', PAUSA_GERAL_DESLIGADA: 'Pausa geral desligada',
  PAUSA_CONVERSA: 'Conversa pausada', PAUSA_CONVERSA_DESLIGADA: 'Conversa liberada', CONFIG_ALTERADA: 'Controles alterados', TETO_80: 'Aviso: 80% do teto', TETO_100: 'Teto atingido, robô pausado',
  META_COBRANCA: 'Cobrança da Meta',
  FICHA: 'Robô registrou dados do cliente', FERRAMENTA_registrar_ficha: 'Robô guardou a ficha', FERRAMENTA_criar_cliente_e_rascunho: 'Robô criou cliente e rascunho',
  FERRAMENTA_chamar_gabriel: 'Robô chamou o Gabriel', FERRAMENTA_encerrar_conversa: 'Robô encerrou a conversa', CLIENTE_CRIADO: 'Cliente criado pelo robô',
  RASCUNHO_CRIADO: 'Rascunho de orçamento criado', RASCUNHO_ATUALIZADO: 'Rascunho atualizado', RASCUNHO_FALHOU: 'Rascunho não gravado', CHAMOU_GABRIEL: 'Passou para o Gabriel',
  FILTRO_BLOQUEOU: 'Filtro de saída bloqueou a resposta', GATILHO_DIRETO: 'Gatilho direto (pessoa, desconto ou fechamento)', FORA_HORARIO: 'Confirmou recebimento fora do horário',
  TAMANHO_MSG: 'Tamanho da mensagem', MEDIDA_ESTRANHA: 'Medida estranha', SUGESTAO_CRIADA: 'Sugestão criada (modo sombra)', CONVERSA_ENCERRADA: 'Conversa encerrada', CONVERSA_RESETADA: 'Conversa resetada (teste)', ROBO_ERRO: 'Falha do robô',
  PROPOSTA_ROBO_REPROVADA: 'Proposta do robô reprovada', PROPOSTA_ROBO_RETIDA: 'Proposta do robô retida', PROPOSTA_ROBO_ERRO: 'Proposta do robô: falha no envio',
};
const ENTREGA: Record<string, string> = { RECEBIDA: '', ENVIANDO: 'enviando…', ENVIADA: 'enviada', ENTREGUE: 'entregue', LIDA: 'lida', FALHOU: 'FALHOU' };
const reais = (v: string | number) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const fone = (t: string) => { const d = t.replace(/^55/, ''); return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : `+${t}`; };
const erroDe = (e: unknown) => (e instanceof TypeError ? 'Sem internet.' : (e as Error).message);

/** Atendimento IA (WhatsApp): conversas, controles (pausa, teto, horário) e log. Só o Presidente. O robô (Claude) responde só no modo Teste; Sombra e Automático chegam nas próximas etapas. */
export function AtendimentoIa() {
  const [aba, setAba] = useState<'conversas' | 'controles' | 'links' | 'relatorio' | 'propostas' | 'log'>('conversas');
  const [painel, setPainel] = useState<Painel | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try { setPainel(await api<Painel>('/api/whatsapp/painel')); } catch (e) { setErro(erroDe(e)); }
  }, []);
  useEffect(() => { carregar(); const t = setInterval(carregar, 30000); return () => clearInterval(t); }, [carregar]);

  const alternarPausa = async () => {
    if (!painel) return;
    setErro(null); setOk(null);
    try {
      const r = await api<{ config: Config }>(painel.config.pausaGeral ? '/api/whatsapp/retomar' : '/api/whatsapp/pausar', { method: 'POST', corpo: {} });
      setOk(r.config.pausaGeral ? 'Robô pausado em todas as conversas.' : 'Robô liberado.'); carregar();
    } catch (e) { setErro(erroDe(e)); }
  };
  const c = painel?.config;

  return (
    <div className="space-y-4">
      <CabecalhoPagina titulo="Atendimento IA (WhatsApp)"
        descricao="Conversas do número oficial da DHC. Nesta etapa o sistema recebe, guarda e envia; o robô entra na próxima. Pausada, a conversa só recebe e grava."
        status={c && <span className="flex flex-wrap gap-2">
          <Badge className={c.pausaGeral ? 'border-amber-500/50 text-amber-700 dark:text-amber-400' : 'border-emerald-500/50 text-emerald-700 dark:text-emerald-400'}>{c.pausaGeral ? 'Robô PAUSADO' : 'Robô liberado'}</Badge>
          <Badge className="text-muted-foreground">{MODO[c.modo]}</Badge>
        </span>}
        acoes={c && <Button size="sm" variant={c.pausaGeral ? 'default' : 'outline'} onClick={alternarPausa}>{c.pausaGeral ? 'Liberar o robô' : 'Pausar tudo'}</Button>} />
      <Mensagens erro={erro} ok={ok} />
      {painel && !(painel.servidor.token && painel.servidor.appSecret && painel.servidor.verifyToken && painel.servidor.phoneNumberId) && (
        <p className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-3 text-sm">O WhatsApp ainda não foi configurado no servidor. Veja a aba <strong>Controles</strong> para saber o que falta.</p>
      )}
      <Pilulas rotulo="Seção" valor={aba} onChange={setAba} opcoes={[['conversas', 'Conversas'], ['controles', 'Controles'], ['links', 'Links do site'], ['relatorio', 'Relatório de links'], ['propostas', 'Propostas do robô'], ['log', 'Log']]} />
      {aba === 'conversas' && <Conversas modo={c?.modo} onErro={setErro} />}
      {aba === 'controles' && painel && <Controles painel={painel} onSalvo={(m) => { setErro(null); setOk(m); carregar(); }} onErro={setErro} />}
      {aba === 'links' && <LinksSite onErro={setErro} onOk={(m) => { setErro(null); setOk(m); }} />}
      {aba === 'relatorio' && <RelatorioLinks onErro={setErro} />}
      {aba === 'propostas' && <PropostasRobo onErro={setErro} />}
      {aba === 'log' && <Log />}
    </div>
  );
}

function Conversas({ modo, onErro }: { modo?: Config['modo']; onErro: (m: string | null) => void }) {
  const [lista, setLista] = useState<Conversa[] | null>(null);
  const [filtro, setFiltro] = useState<'TODAS' | 'ESPERANDO' | 'PAUSADA'>('TODAS');
  const [busca, setBusca] = useState('');
  const [aberta, setAberta] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try { setLista((await api<{ conversas: Conversa[] }>('/api/whatsapp/conversas')).conversas); } catch (e) { onErro(erroDe(e)); }
  }, [onErro]);
  useEffect(() => { carregar(); const t = setInterval(carregar, 15000); return () => clearInterval(t); }, [carregar]);

  if (aberta) return <Detalhe id={aberta} modo={modo} onVoltar={() => { setAberta(null); carregar(); }} onErro={onErro} />;
  const q = busca.trim().toLowerCase();
  const itens = (lista ?? []).filter((c) => (filtro === 'ESPERANDO' ? c.semResposta : filtro === 'PAUSADA' ? c.status === 'PAUSADA' : true)
    && (!q || `${c.nomePerfil ?? ''} ${c.cliente ?? ''} ${c.telefone}`.toLowerCase().includes(q)));
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <CampoBusca placeholder="Buscar por nome ou telefone" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <Pilulas rotulo="Filtro" valor={filtro} onChange={setFiltro} opcoes={[['TODAS', 'Todas'], ['ESPERANDO', 'Sem resposta'], ['PAUSADA', 'Pausadas']]} />
      </div>
      {lista && itens.length === 0 && <Vazio>Nenhuma conversa ainda.</Vazio>}
      {itens.map((c) => {
        const st = STATUS[c.status] ?? STATUS.ROBO!;
        return (
          <button key={c.id} type="button" onClick={() => setAberta(c.id)} className="block w-full rounded-2xl border bg-card p-3 text-left text-sm shadow-sm hover:bg-muted">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{c.cliente ?? c.nomePerfil ?? fone(c.telefone)}</span>
              <span className="text-xs text-muted-foreground">{fone(c.telefone)}</span>
              <Badge className={st.cor}>{st.texto}</Badge>
              {c.naoLidas > 0 && <Badge className="border-red-500/50 text-red-700 dark:text-red-400">{c.naoLidas} nova(s)</Badge>}
              {!c.janelaAberta && <Badge className="text-muted-foreground">Fora da janela de 24h</Badge>}
              <span className="ml-auto text-xs text-muted-foreground">{dataHoraBR(c.ultimaMsgEm)}</span>
            </div>
            {c.status === 'AGUARDANDO_GABRIEL' && c.pausaMotivo && <p className="mt-1 text-xs font-medium text-red-700 dark:text-red-400">Motivo: {c.pausaMotivo}</p>}
            <p className="mt-1 truncate text-muted-foreground">{c.previaDirecao === 'SAIDA' ? 'Você/robô: ' : ''}{c.previa ?? ''}</p>
          </button>
        );
      })}
    </div>
  );
}

function Detalhe({ id, modo, onVoltar, onErro }: { id: string; modo?: Config['modo']; onVoltar: () => void; onErro: (m: string | null) => void }) {
  const [d, setD] = useState<{ conversa: Conversa; mensagens: Msg[]; acoes: Acao[] } | null>(null);
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);


  const carregar = useCallback(async () => {
    try { setD(await api(`/api/whatsapp/conversas/${id}`)); } catch (e) { onErro(erroDe(e)); }
  }, [id, onErro]);
  useEffect(() => { carregar(); const t = setInterval(carregar, 10000); return () => clearInterval(t); }, [carregar]);

  const acao = async (caminho: string, corpo?: object) => {
    onErro(null);
    try { setD(await api(`/api/whatsapp/conversas/${id}/${caminho}`, { method: 'POST', corpo: corpo ?? {} })); } catch (e) { onErro(erroDe(e)); }
  };
  const resetar = async () => {
    if (!window.confirm('Resetar esta conversa? Apaga as mensagens, o que o robô coletou, o motivo da chamada, o vínculo com o cliente e o rascunho dela (e o cliente, se o robô o cadastrou e nada mais depende dele). O robô recomeça como se fosse um cliente novo. O log e o gasto ficam. Só vale no modo Teste.')) return;
    await acao('resetar');
  };
  const enviar = async () => {
    if (!texto.trim() || enviando) return;
    setEnviando(true); onErro(null);
    try { await api(`/api/whatsapp/conversas/${id}/mensagens`, { method: 'POST', corpo: { texto } }); setTexto(''); await carregar(); }
    catch (e) { onErro(erroDe(e)); } finally { setEnviando(false); }
  };
  if (!d) return <Vazio>Carregando…</Vazio>;
  const c = d.conversa;
  const st = STATUS[c.status] ?? STATUS.ROBO!;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={onVoltar}>← Voltar</Button>
        <span className="font-medium">{c.cliente ?? c.nomePerfil ?? fone(c.telefone)}</span>
        <span className="text-xs text-muted-foreground">{fone(c.telefone)}</span>
        <Badge className={st.cor}>{st.texto}</Badge>
        <span className="ml-auto flex gap-2">
          {c.status === 'PAUSADA'
            ? <Button size="sm" onClick={() => acao('retomar')}>Liberar para o robô</Button>
            : <Button size="sm" variant="outline" onClick={() => acao('pausar')}>Pausar esta conversa</Button>}
          {modo === 'TESTE' && <Button size="sm" variant="outline" onClick={resetar}>Resetar conversa (teste)</Button>}
        </span>
      </div>
      {c.status === 'PAUSADA' && <p className="text-xs text-muted-foreground">{c.pausaMotivo ?? 'Pausada'}{c.pausadaAte ? ` até ${dataHoraBR(c.pausadaAte)}` : ' (até você liberar)'}. Respondendo daqui, a conversa pausa por 12 horas.</p>}
      {c.status === 'AGUARDANDO_GABRIEL' && c.pausaMotivo && <p className="rounded-lg border border-red-300 bg-red-50 p-2 text-xs font-medium text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-400">Motivo da chamada: {c.pausaMotivo}</p>}
      <div className="max-h-[55vh] space-y-2 overflow-y-auto rounded-2xl border bg-muted/30 p-3">
        {d.mensagens.length === 0 && <Vazio>Sem mensagens.</Vazio>}
        {d.mensagens.map((m) => (
          <div key={m.id} className={`flex ${m.direcao === 'SAIDA' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${m.direcao === 'SAIDA' ? 'bg-primary/10' : 'bg-card border'}`}>
              {m.temMidia && m.midiaTipo?.startsWith('image/') && <img src={`/api/whatsapp/mensagens/${m.id}/midia`} alt="Foto do cliente" className="mb-1 max-h-64 rounded-lg" />}
              {m.temMidia && m.midiaTipo?.startsWith('audio/') && <audio controls src={`/api/whatsapp/mensagens/${m.id}/midia`} className="mb-1 max-w-full" />}
              {m.temMidia && !m.midiaTipo?.startsWith('image/') && !m.midiaTipo?.startsWith('audio/') && <a className="mb-1 block underline" href={`/api/whatsapp/mensagens/${m.id}/midia`} target="_blank" rel="noreferrer">Abrir arquivo ({m.tipo})</a>}
              {!m.temMidia && m.tipo !== 'text' && !m.texto && <em className="text-muted-foreground">[{m.tipo}]{m.midiaStatus === 'PENDENTE' ? ' baixando…' : m.midiaStatus === 'FALHOU' ? ' não foi possível baixar' : ''}</em>}
              {m.texto && <p className="whitespace-pre-wrap">{m.texto}</p>}
              {m.linkUrl && m.linkUrl.startsWith('https://') && (
                <a href={m.linkUrl} target="_blank" rel="noopener noreferrer" className="mt-2 block rounded-xl border bg-card px-3 py-2 text-xs hover:bg-muted">
                  <span className="block font-semibold text-primary">{m.linkChave === 'INSTAGRAM' ? 'Ver Instagram' : 'Ver fotos'} ↗</span>
                  <span className="block break-all text-muted-foreground">{m.linkUrl.replace(/^https:\/\//, '')}</span>
                </a>
              )}
              <p className="mt-1 text-[11px] text-muted-foreground">
                {m.direcao === 'SAIDA' ? (m.origem === 'ROBO' ? 'Robô' : m.usuario ?? 'Você') : 'Cliente'} · {dataHoraBR(m.criadoEm)}
                {ENTREGA[m.statusEntrega] ? ` · ${ENTREGA[m.statusEntrega]}` : ''}{m.erro ? ` · ${m.erro}` : ''}
              </p>
            </div>
          </div>
        ))}
      </div>
      {c.janelaAberta ? (
        <div className="space-y-2">
          <textarea className={classeTextarea} rows={3} maxLength={4096} placeholder="Responder ao cliente (sai pelo número oficial)" value={texto} onChange={(e) => setTexto(e.target.value)} />
          <Button onClick={enviar} disabled={enviando || !texto.trim()}>{enviando ? 'Enviando…' : 'Enviar'}</Button>
        </div>
      ) : <p className="rounded-xl border p-3 text-sm text-muted-foreground">Passaram mais de 24 horas da última mensagem do cliente: a Meta só permite mensagem modelo (template). Esse envio chega numa próxima etapa.</p>}
      <Painel titulo="O que o sistema fez nesta conversa">
        {d.acoes.length === 0 ? <Vazio>Nada ainda.</Vazio> : <ul className="space-y-1 text-xs">{d.acoes.map((a) => <li key={a.id}><span className="text-muted-foreground">{dataHoraBR(a.criadoEm)}</span> · {ACAO[a.tipo] ?? a.tipo}{motivoDe(a) ? ` (${motivoDe(a)})` : ''}{a.usuario ? ` (${a.usuario})` : ''}</li>)}</ul>}
      </Painel>
    </div>
  );
}

function Controles({ painel, onSalvo, onErro }: { painel: Painel; onSalvo: (m: string) => void; onErro: (m: string | null) => void }) {
  const { config: c, uso: u, servidor: s } = painel;
  const [f, setF] = useState({ modo: c.modo, horaInicio: String(c.horaInicio), horaFim: String(c.horaFim), tetoMensalBrl: c.tetoMensalBrl, cambioUsdBrl: c.cambioUsdBrl, modeloIa: c.modeloIa,
    precoEntradaUsd: c.precoEntradaUsd, precoSaidaUsd: c.precoSaidaUsd, precoCacheUsd: c.precoCacheUsd, modoPropostaRobo: c.modoPropostaRobo });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const salvar = async () => {
    onErro(null);
    try {
      await api('/api/whatsapp/config', { method: 'PUT', corpo: { ...f, horaInicio: Number(f.horaInicio), horaFim: Number(f.horaFim) } });
      onSalvo('Controles salvos.');
    } catch (e) { onErro(erroDe(e)); }
  };
  const pct = Math.min(100, u.percentual);
  const tom = u.tetoEstourado ? 'bg-red-500' : u.alertaEm80 ? 'bg-amber-500' : 'bg-emerald-500';
  const item = (nome: string, certo: boolean) => <li key={nome} className={certo ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}>{certo ? '✓' : '✗'} {nome}</li>;
  return (
    <div className="space-y-4">
      <Painel titulo={`Gasto de IA em ${u.mes.slice(5)}/${u.mes.slice(0, 4)}`}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Numero rotulo="IA no mês" valor={reais(u.iaBrl)} apoio={`teto ${reais(u.tetoBrl)}`} tom={u.tetoEstourado ? 'alerta' : u.alertaEm80 ? 'aviso' : 'bom'} />
          <Numero rotulo="Meta (modelos)" valor={reais(u.metaBrl)} apoio="não conta no teto" />
          <Numero rotulo="Chamadas da IA" valor={u.chamadasIa} apoio={`${u.conversasNoMes} conversa(s)`} />
          <Numero rotulo="Custo por conversa" valor={u.custoPorConversaBrl ? reais(u.custoPorConversaBrl) : '—'} />
        </div>
        <div className="mt-3 h-3 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Gasto do mês">
          <div className={`h-full ${tom}`} style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{u.percentual.toFixed(1)}% do teto. Aos 80% o sistema avisa no chat; aos 100% o robô pausa sozinho e só volta quando você aumenta o teto.</p>
      </Painel>
      <Painel titulo="Controles">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs"><span>Modo</span>
            <select className={classeSelect} value={f.modo} onChange={set('modo')}>{Object.entries(MODO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="flex flex-col gap-1 text-xs"><span>Modelo do Claude (nome da API)</span><Input value={f.modeloIa} onChange={set('modeloIa')} /></label>
          <label className="flex flex-col gap-1 text-xs"><span>Teto mensal de IA (R$)</span><Input inputMode="decimal" value={f.tetoMensalBrl} onChange={set('tetoMensalBrl')} /></label>
          <label className="flex flex-col gap-1 text-xs"><span>Câmbio (R$ por US$)</span><Input inputMode="decimal" value={f.cambioUsdBrl} onChange={set('cambioUsdBrl')} /></label>
          <label className="flex flex-col gap-1 text-xs"><span>Atendimento normal começa às (hora)</span><Input inputMode="numeric" value={f.horaInicio} onChange={set('horaInicio')} /></label>
          <label className="flex flex-col gap-1 text-xs"><span>Atendimento normal termina às (hora)</span><Input inputMode="numeric" value={f.horaFim} onChange={set('horaFim')} /></label>
          <label className="flex flex-col gap-1 text-xs"><span>Preço entrada (US$ por milhão de tokens)</span><Input inputMode="decimal" value={f.precoEntradaUsd} onChange={set('precoEntradaUsd')} /></label>
          <label className="flex flex-col gap-1 text-xs"><span>Preço saída (US$ por milhão)</span><Input inputMode="decimal" value={f.precoSaidaUsd} onChange={set('precoSaidaUsd')} /></label>
          <label className="flex flex-col gap-1 text-xs"><span>Preço cache lido (US$ por milhão)</span><Input inputMode="decimal" value={f.precoCacheUsd} onChange={set('precoCacheUsd')} /></label>
          <label className="flex flex-col gap-1 text-xs"><span>Proposta automática do robô</span>
            <select className={classeSelect} value={f.modoPropostaRobo} onChange={set('modoPropostaRobo')}>{Object.entries(MODO_PROPOSTA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Fora do horário normal o robô só confirma o recebimento, uma vez, e continua de manhã.</p>
        <p className="mt-1 text-xs text-muted-foreground">Proposta automática: mesmo ligada, nesta fase o robô só monta e manda o orçamento sozinho numa conversa do número de teste.</p>
        <Button className="mt-3" onClick={salvar}>Salvar controles</Button>
      </Painel>
      <Painel titulo="Conexão com a Meta (no servidor)">
        <ul className="space-y-1 text-sm">
          {item('WHATSAPP_TOKEN', s.token)}{item('WHATSAPP_APP_SECRET', s.appSecret)}{item('WHATSAPP_VERIFY_TOKEN', s.verifyToken)}{item('WHATSAPP_PHONE_NUMBER_ID', s.phoneNumberId)}
          {item('Esta empresa é a dona do número (WHATSAPP_LOJA_ID)', s.lojaConfigurada)}
        </ul>
        <h4 className="mt-3 text-sm font-medium">Robô (Claude)</h4>
        <ul className="space-y-1 text-sm">
          {item('ANTHROPIC_API_KEY (chave do Claude)', s.chaveIa)}
          {item('WHATSAPP_USUARIO_ID (usuário Atendente - Nível 1 do robô)', s.usuarioRobo)}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">Manual em vigor: <strong>{painel.manual?.versaoEmVigor ?? '-'}</strong>. Sem a chave do Claude o robô fica desligado (a conversa só é recebida e gravada). Sem o usuário, o robô atende mas não cria cliente nem rascunho: chama o Gabriel.</p>
        <p className="mt-2 text-xs text-muted-foreground">Os valores ficam só nas variáveis do Easypanel; nunca aparecem aqui. No painel da Meta, cadastre o webhook como <code>https://SEU-DOMÍNIO{s.caminhoWebhook}</code> com o campo <strong>messages</strong>.</p>
      </Painel>
    </div>
  );
}

function Log() {
  const [acoes, setAcoes] = useState<Acao[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => { api<{ acoes: Acao[] }>('/api/whatsapp/log').then((r) => setAcoes(r.acoes)).catch((e) => setErro(erroDe(e))); }, []);
  return (
    <div className="space-y-2">
      <Mensagens erro={erro} />
      {acoes && acoes.length === 0 && <Vazio>Nada registrado ainda.</Vazio>}
      {acoes?.map((a) => (
        <div key={a.id} className="rounded-xl border bg-card p-2 text-sm">
          <span className="text-xs text-muted-foreground">{dataHoraBR(a.criadoEm)}</span> · <strong>{ACAO[a.tipo] ?? a.tipo}</strong>
          {motivoDe(a) && <span className="text-muted-foreground"> · {motivoDe(a)}</span>}
          {(a.cliente || a.telefone) && <span className="text-muted-foreground"> · {a.cliente ?? fone(a.telefone ?? '')}</span>}
          {a.usuario && <span className="text-muted-foreground"> · {a.usuario}</span>}
        </div>
      ))}
    </div>
  );
}

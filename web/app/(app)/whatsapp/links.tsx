'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Mensagens } from '@/components/cadastro/campos';
import { Numero, Painel, Pilulas, Vazio } from '@/components/pagina';
import { api } from '@/lib/cliente';
import { dataHoraBR } from '../pedidos/formato';

/**
 * Links do site no robô do WhatsApp (0.0.151, Gabriel 19/12/2026): cadastro por modelo (oficial e de teste), estado do recurso
 * (Desligado, Teste, Ativo), conferência e relatório. Só o Presidente (a página já exige a permissão). O robô nunca escreve o endereço:
 * tudo vem daqui.
 */
export type Conferencia = { conferidoEm: string | null; ok: boolean | null; previaOk: boolean | null; erro: string | null; imagem: string | null; titulo: string | null; falhas: number; foraCirculacao: boolean };
export type LinkTela = {
  chave: string; nome: string; tipo: 'GERAL' | 'MODELO'; categoria: 'CORTINA' | 'PERSIANA' | 'ESPECIAL' | null;
  urlOficial: string | null; urlTeste: string | null; ativoOficial: boolean; ativoTeste: boolean; fotosReais: boolean;
  oficial: Conferencia; teste: Conferencia; atualizadoPor: string | null; atualizadoEm: string;
};
type Estado = 'DESLIGADO' | 'TESTE' | 'ATIVO';
type PainelLinks = { estado: Estado; dominioOficial: string | null; dominioTeste: string | null; instagramEmpresa: string | null; numeroAtualETeste: boolean; links: LinkTela[] };
type Campo = 'urlOficial' | 'urlTeste' | 'fotos' | 'ativoOficial' | 'ativoTeste' | 'testar';

const erroDe = (e: unknown) => (e instanceof TypeError ? 'Sem internet.' : (e as Error).message);
const verde = 'border-emerald-500/50 text-emerald-700 dark:text-emerald-400';
const ambar = 'border-amber-500/50 text-amber-700 dark:text-amber-400';
const vermelho = 'border-red-500/50 text-red-700 dark:text-red-400';

const ESTADOS: { valor: Estado; titulo: string; texto: string; cor: string }[] = [
  { valor: 'DESLIGADO', titulo: 'Desligado', texto: 'Ninguém recebe link. O robô segue a conversa só com texto. É como o recurso nasce.', cor: 'text-muted-foreground' },
  { valor: 'TESTE', titulo: 'Teste', texto: 'Só as conversas do número de teste recebem link, inclusive o endereço de rascunho do site. Cliente real não recebe nada.', cor: ambar },
  { valor: 'ATIVO', titulo: 'Ativo', texto: 'Cliente real passa a receber o link OFICIAL dos modelos que você ativou. O teste continua como está. Rascunho nunca chega a cliente real.', cor: verde },
];

// ───────────────────────── Links do site ─────────────────────────

export function LinksSite({ onErro, onOk }: { onErro: (m: string | null) => void; onOk: (m: string) => void }) {
  const [p, setP] = useState<PainelLinks | null>(null);
  const [confirmar, setConfirmar] = useState(false);
  const [trocando, setTrocando] = useState(false);
  const [dom, setDom] = useState({ oficial: '', teste: '' });
  const [erroDom, setErroDom] = useState<string | null>(null);
  const [salvandoDom, setSalvandoDom] = useState(false);

  const aplicar = useCallback((novo: PainelLinks) => { setP(novo); setDom({ oficial: novo.dominioOficial ?? '', teste: novo.dominioTeste ?? '' }); }, []);
  const carregar = useCallback(async () => {
    try { aplicar(await api<PainelLinks>('/api/whatsapp/links')); } catch (e) { onErro(erroDe(e)); }
  }, [aplicar, onErro]);
  useEffect(() => { carregar(); }, [carregar]);

  const trocarEstado = async (estado: Estado) => {
    onErro(null); setTrocando(true);
    try {
      aplicar(await api<PainelLinks>('/api/whatsapp/links/config', { method: 'PUT', corpo: { estado } }));
      onOk(estado === 'ATIVO' ? 'Links ativos para clientes reais.' : estado === 'TESTE' ? 'Links em modo teste.' : 'Links desligados.');
      setConfirmar(false);
    } catch (e) { onErro(erroDe(e)); setConfirmar(false); } finally { setTrocando(false); }
  };
  const salvarDominios = async () => {
    setErroDom(null); setSalvandoDom(true);
    try {
      aplicar(await api<PainelLinks>('/api/whatsapp/links/config', { method: 'PUT', corpo: { dominioOficial: dom.oficial.trim() || null, dominioTeste: dom.teste.trim() || null } }));
      onOk('Domínios salvos.');
    } catch (e) { setErroDom(erroDe(e)); } finally { setSalvandoDom(false); }
  };
  const trocarLink = (l: LinkTela) => setP((a) => (a ? { ...a, links: a.links.map((x) => (x.chave === l.chave ? l : x)) } : a));

  const grupos = useMemo(() => {
    const ls = p?.links ?? [];
    return {
      gerais: ls.filter((l) => l.tipo === 'GERAL' && l.chave !== 'INSTAGRAM'),
      instagram: ls.filter((l) => l.chave === 'INSTAGRAM'),
      cortinas: ls.filter((l) => l.categoria === 'CORTINA'),
      persianas: ls.filter((l) => l.categoria === 'PERSIANA'),
      especiais: ls.filter((l) => l.categoria === 'ESPECIAL'),
    };
  }, [p]);

  if (!p) return <Vazio>Carregando…</Vazio>;
  const ativosReais = p.links.filter((l) => l.ativoOficial).length;
  const linhas = (ls: LinkTela[]) => ls.map((l) => <LinhaLink key={l.chave} link={l} onAtualizado={trocarLink} />);

  return (
    <div className="space-y-4">
      <Painel titulo="Estado do recurso">
        <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Estado dos links do site">
          {ESTADOS.map((e) => {
            const atual = p.estado === e.valor;
            return (
              <button key={e.valor} type="button" role="radio" aria-checked={atual} disabled={trocando || atual}
                onClick={() => (e.valor === 'ATIVO' ? setConfirmar(true) : trocarEstado(e.valor))}
                className={`rounded-2xl border p-3 text-left text-sm transition-colors ${atual ? 'border-primary bg-primary/10' : 'bg-card hover:bg-muted'} disabled:cursor-default`}>
                <span className="flex items-center gap-2"><span className="font-semibold">{e.titulo}</span>{atual && <Badge className={e.cor}>Estado atual</Badge>}</span>
                <span className="mt-1 block text-xs text-muted-foreground">{e.texto}</span>
              </button>
            );
          })}
        </div>
        <p className={`mt-3 rounded-xl border p-3 text-sm ${p.numeroAtualETeste ? 'border-amber-500/50 bg-amber-500/10' : 'border-sky-500/50 bg-sky-500/10'}`}>
          {p.numeroAtualETeste
            ? <>O número do WhatsApp que o servidor usa agora é de <strong>TESTE</strong>. As conversas dele recebem os links de teste.</>
            : <>O número do WhatsApp que o servidor usa agora é <strong>REAL</strong> (clientes de verdade): só o link oficial é enviado. Para testar com rascunho, use o número de teste (variável <code>WHATSAPP_NUMEROS_TESTE</code> no Easypanel).</>}
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs"><span>Domínio oficial (só o endereço, sem https)</span>
            <Input value={dom.oficial} onChange={(e) => setDom({ ...dom, oficial: e.target.value })} placeholder="dhcpersianas.com.br" autoCapitalize="none" autoCorrect="off" /></label>
          <label className="flex flex-col gap-1 text-xs"><span>Domínio de teste (rascunho do site)</span>
            <Input value={dom.teste} onChange={(e) => setDom({ ...dom, teste: e.target.value })} placeholder="rascunho.dhcpersianas.com.br" autoCapitalize="none" autoCorrect="off" /></label>
        </div>
        {erroDom && <p role="alert" className="mt-2 text-xs font-medium text-red-700 dark:text-red-400">{erroDom}</p>}
        <Button className="mt-3" size="sm" variant="outline" onClick={salvarDominios} carregando={salvandoDom}
          disabled={dom.oficial.trim() === (p.dominioOficial ?? '') && dom.teste.trim() === (p.dominioTeste ?? '')}>Salvar domínios</Button>
        <p className="mt-2 text-xs text-muted-foreground">O endereço oficial só aceita o domínio oficial; o de teste aceita o domínio de rascunho ou o oficial. Para o estado Ativo, o Site oficial precisa estar cadastrado e testado.</p>
      </Painel>

      <Secao titulo="Gerais">{linhas(grupos.gerais)}</Secao>
      <Secao titulo="Instagram">{linhas(grupos.instagram)}</Secao>
      <Secao titulo="Modelos: Cortinas">{linhas(grupos.cortinas)}</Secao>
      <Secao titulo="Modelos: Persianas">{linhas(grupos.persianas)}</Secao>
      <Secao titulo="Modelos: Especiais">{linhas(grupos.especiais)}</Secao>

      {confirmar && (
        <div data-sl="fundo" className="fixed inset-0 z-[55] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="links-ativar-titulo"
          onKeyDown={(e) => { if (e.key === 'Escape' && !trocando) setConfirmar(false); }}>
          <div data-sl="modal" className="flex max-h-[90vh] w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-2xl border bg-card p-5 shadow-lg">
            <h2 id="links-ativar-titulo" className="text-lg font-semibold">Ativar links para clientes reais?</h2>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              <li>A partir de agora, <strong>clientes de verdade</strong> podem receber o link <strong>oficial</strong> dos modelos ativos.</li>
              <li>{ativosReais === 0 ? <><strong>Nenhum modelo está ativo para clientes ainda</strong>: ninguém recebe link até você ativar algum.</> : <>Hoje há <strong>{ativosReais}</strong> link(s) ativo(s) para clientes.</>}</li>
              <li>Endereço de rascunho <strong>nunca</strong> vai para cliente real.</li>
              <li>Você pode voltar para Teste ou Desligado a qualquer momento.</li>
            </ul>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setConfirmar(false)} disabled={trocando}>Cancelar</Button>
              <Button type="button" autoFocus onClick={() => trocarEstado('ATIVO')} carregando={trocando}>Sim, ativar para clientes</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="px-1 text-sm font-semibold tracking-tight">{titulo}</h3>
      {children}
    </section>
  );
}

function ResultadoConferencia({ c, vazio, semPrevia }: { c: Conferencia; vazio: string; semPrevia?: boolean }) {
  if (!c.conferidoEm) return <p className="text-xs text-muted-foreground">{vazio}</p>;
  const sim = (v: boolean | null) => (v ? <span className="text-emerald-700 dark:text-emerald-400">sim</span> : <span className="font-medium text-red-700 dark:text-red-400">não</span>);
  return (
    <div className="space-y-0.5 text-xs">
      <p className="text-muted-foreground">Conferida em {dataHoraBR(c.conferidoEm)} · {semPrevia ? <>endereço do perfil: {sim(c.ok)}</> : <>respondeu: {sim(c.ok)} · prévia completa: {sim(c.previaOk)}</>}</p>
      {c.titulo && c.ok && <p className="truncate text-muted-foreground">Título da prévia: {c.titulo}</p>}
      {c.erro && <p className="font-medium text-red-700 dark:text-red-400">Erro: {c.erro}</p>}
      {c.foraCirculacao
        ? <p className="font-medium text-red-700 dark:text-red-400">Fora de circulação: o robô não usa este link até uma nova conferência boa.</p>
        : c.falhas > 0 && <p className="text-amber-700 dark:text-amber-400">{c.falhas} conferência ruim seguida; na segunda, o link sai de circulação.</p>}
    </div>
  );
}

function LinhaLink({ link: l, onAtualizado }: { link: LinkTela; onAtualizado: (l: LinkTela) => void }) {
  const instagram = l.chave === 'INSTAGRAM';
  const [of, setOf] = useState(l.urlOficial ?? '');
  const [te, setTe] = useState(l.urlTeste ?? '');
  const [erros, setErros] = useState<Partial<Record<Campo, string>>>({});
  const [ocupado, setOcupado] = useState<Campo | null>(null);
  useEffect(() => setOf(l.urlOficial ?? ''), [l.urlOficial]);
  useEffect(() => setTe(l.urlTeste ?? ''), [l.urlTeste]);

  const sujoOf = of.trim() !== (l.urlOficial ?? '');
  const sujoTe = te.trim() !== (l.urlTeste ?? '');
  const erro = (c: Campo, m: string | null) => setErros((e) => { const n = { ...e }; if (m) n[c] = m; else delete n[c]; return n; });

  const gravar = async (campo: Campo, corpo: object): Promise<boolean> => {
    erro(campo, null); setOcupado(campo);
    try {
      const r = await api<{ link: LinkTela }>(`/api/whatsapp/links/${l.chave}`, { method: 'PUT', corpo });
      onAtualizado(r.link);
      return true;
    } catch (e) { erro(campo, erroDe(e)); return false; } finally { setOcupado(null); }
  };
  const salvarUrls = async () => {
    if (sujoOf) await gravar('urlOficial', { urlOficial: of.trim() || null });
    if (sujoTe && !instagram) await gravar('urlTeste', { urlTeste: te.trim() || null });
  };
  const testar = async () => {
    erro('testar', null); setOcupado('testar');
    try {
      const r = await api<{ link: LinkTela }>(`/api/whatsapp/links/${l.chave}/testar`, { method: 'POST', corpo: {} });
      onAtualizado(r.link);
    } catch (e) { erro('testar', erroDe(e)); } finally { setOcupado(null); }
  };
  const aoEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); void salvarUrls(); } };
  const sujo = sujoOf || sujoTe;
  const busy = ocupado !== null;

  const Mensagem = ({ c }: { c: Campo }) => (erros[c] ? <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-400">{erros[c]}</p> : null);
  const Abrir = ({ url }: { url: string | null }) => (url
    ? <Button asChild size="sm" variant="outline"><a href={url} target="_blank" rel="noopener noreferrer">Abrir</a></Button>
    : <Button size="sm" variant="outline" disabled>Abrir</Button>);
  const Testar = ({ url }: { url: string | null }) => (
    <Button size="sm" variant="outline" onClick={testar} carregando={ocupado === 'testar'} disabled={!url || sujo || (busy && ocupado !== 'testar')} title={sujo ? 'Salve os endereços antes de testar.' : undefined}>{instagram ? 'Conferir endereço' : 'Testar agora'}</Button>);
  const Chave = ({ campo, marcado, rotulo, desligado, onChange }: { campo: Campo; marcado: boolean; rotulo: string; desligado?: boolean; onChange: (v: boolean) => void }) => (
    <div>
      <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
        <input type="checkbox" className="size-5 accent-primary" checked={marcado} disabled={busy || sujo || desligado} onChange={(e) => onChange(e.target.checked)} />
        <span>{rotulo}</span>
      </label>
      <Mensagem c={campo} />
    </div>
  );

  return (
    <div className="rounded-2xl border bg-card p-3 text-sm shadow-sm sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-base font-semibold">{l.nome}</h4>
        {l.ativoOficial && <Badge className={verde}>Ativo para clientes</Badge>}
        {!instagram && l.ativoTeste && <Badge className={ambar}>Ativo no teste</Badge>}
        {!l.ativoOficial && !l.ativoTeste && <Badge className="text-muted-foreground">Inativo</Badge>}
        {(l.oficial.foraCirculacao || l.teste.foraCirculacao) && <Badge className={vermelho}>Fora de circulação</Badge>}
        {l.atualizadoPor && <span className="ml-auto text-[11px] text-muted-foreground">Editado por {l.atualizadoPor} em {dataHoraBR(l.atualizadoEm)}</span>}
      </div>

      <div className={`mt-3 grid gap-4 ${instagram ? '' : 'lg:grid-cols-2'}`}>
        <div className="space-y-2">
          <label className="flex flex-col gap-1 text-xs"><span className="font-medium">{instagram ? 'Endereço do perfil (vale no teste e para clientes)' : 'URL oficial (clientes reais)'}</span>
            <Input value={of} onChange={(e) => { setOf(e.target.value); erro('urlOficial', null); }} onKeyDown={aoEnter} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false}
              placeholder={instagram ? 'https://www.instagram.com/seuperfil/' : 'https://seu-dominio.com.br/pagina'} aria-invalid={!!erros.urlOficial} /></label>
          <Mensagem c="urlOficial" />
          <div className="flex flex-wrap gap-2"><Abrir url={l.urlOficial} /><Testar url={l.urlOficial} /></div>
          <ResultadoConferencia c={l.oficial} semPrevia={instagram} vazio={instagram ? 'Ainda não conferido. O sistema confere só o endereço do perfil (não lê a página do Instagram).' : 'Ainda não conferida.'} />
        </div>
        {!instagram && (
          <div className="space-y-2">
            <label className="flex flex-col gap-1 text-xs"><span className="font-medium">URL de teste (opcional, rascunho)</span>
              <Input value={te} onChange={(e) => { setTe(e.target.value); erro('urlTeste', null); }} onKeyDown={aoEnter} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                placeholder="https://rascunho.seu-dominio.com.br/pagina" aria-invalid={!!erros.urlTeste} /></label>
            <Mensagem c="urlTeste" />
            <div className="flex flex-wrap gap-2"><Abrir url={l.urlTeste} /><Testar url={l.urlTeste} /></div>
            <ResultadoConferencia c={l.teste} vazio="Ainda não conferida." />
          </div>
        )}
      </div>
      {sujo && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={salvarUrls} carregando={ocupado === 'urlOficial' || ocupado === 'urlTeste'} disabled={busy && ocupado !== 'urlOficial' && ocupado !== 'urlTeste'}>Salvar endereços</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setOf(l.urlOficial ?? ''); setTe(l.urlTeste ?? ''); setErros({}); }}>Desfazer</Button>
          <span className="text-xs text-muted-foreground">Trocar o endereço deixa aquele ambiente inativo até você testar e ativar de novo.</span>
        </div>
      )}
      <Mensagem c="testar" />

      <div className="mt-3 flex flex-wrap items-start gap-x-6 gap-y-1 border-t pt-2">
        {!instagram && <Chave campo="fotos" marcado={l.fotosReais} rotulo="A página oficial tem fotos reais deste modelo" onChange={(v) => void gravar('fotos', { fotosReais: v })} />}
        {!instagram && <Chave campo="ativoTeste" marcado={l.ativoTeste} rotulo="Ativo no teste" desligado={!l.urlTeste} onChange={(v) => void gravar('ativoTeste', { ativoTeste: v })} />}
        <Chave campo="ativoOficial" marcado={l.ativoOficial} rotulo={instagram ? 'Ativo (teste e clientes)' : 'Ativo para clientes'} desligado={!l.urlOficial}
          onChange={(v) => void gravar('ativoOficial', { ativoOficial: v })} />
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {instagram
          ? 'Basta salvar o endereço do perfil da empresa e ligar a chave: o sistema confere o endereço sozinho, sem prévia obrigatória. Se a Meta não gerar prévia, o cliente recebe um cartão com a foto da empresa e o botão Ver Instagram (nunca o link solto).'
          : 'Para ativar: salve o endereço, clique em Testar agora, marque as fotos reais (oficial) e ligue a chave. A ativação só funciona com a última conferência boa.'}
      </p>
    </div>
  );
}

// ───────────────────────── Relatório de links ─────────────────────────

type Relatorio = {
  ambiente: 'TESTE' | 'REAL'; desde: string; ate: string;
  totais: { momentos: number; cartoes: number; falhas: number; lacunas: number };
  porChave: { chave: string; nome: string; enviadas: number; falhas: number }[];
  porMomento: { momento: string; momentos: number; cartoes: number }[];
  lacunas: { chave: string; nome: string; quantidade: number }[];
};
const MOMENTOS: [string, string][] = [['PEDIU_FOTO', 'Pediu foto'], ['DUVIDA', 'Dúvida entre modelos'], ['HESITOU', 'Hesitou'], ['VOU_PENSAR', 'Vou pensar'], ['PEDIU_REDE', 'Instagram']];
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const diasAtras = (n: number) => new Date(Date.parse(`${hojeSP()}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const brData = (iso: string) => iso.split('-').reverse().join('/');

export function RelatorioLinks({ onErro }: { onErro: (m: string | null) => void }) {
  const [ambiente, setAmbiente] = useState<'TESTE' | 'REAL'>('REAL');
  const [preset, setPreset] = useState<'7' | '30' | '90' | 'outro'>('30');
  const [desde, setDesde] = useState(() => diasAtras(29));
  const [ate, setAte] = useState(() => hojeSP());
  const [r, setR] = useState<Relatorio | null>(null);

  const escolher = (v: '7' | '30' | '90' | 'outro') => { setPreset(v); if (v !== 'outro') { setDesde(diasAtras(Number(v) - 1)); setAte(hojeSP()); } };
  useEffect(() => {
    if (!desde || !ate || desde > ate) return;
    let vivo = true;
    setR(null);
    api<Relatorio>(`/api/whatsapp/links/relatorio?ambiente=${ambiente}&desde=${desde}&ate=${ate}`).then((x) => { if (vivo) { setR(x); onErro(null); } }).catch((e) => { if (vivo) onErro(erroDe(e)); });
    return () => { vivo = false; };
  }, [ambiente, desde, ate, onErro]);

  const vazio = r && r.totais.momentos === 0 && r.totais.falhas === 0 && r.totais.lacunas === 0;
  const linha = (k: string, esq: React.ReactNode, dir: React.ReactNode) => (
    <li key={k} className="flex items-center justify-between gap-3 border-b py-1.5 last:border-0"><span className="min-w-0 truncate">{esq}</span><span className="shrink-0 tabular-nums text-muted-foreground">{dir}</span></li>);

  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-2">
        <Pilulas rotulo="Ambiente do relatório" valor={ambiente} onChange={setAmbiente} opcoes={[['REAL', 'Clientes reais'], ['TESTE', 'Teste']]} />
        <Pilulas rotulo="Período" valor={preset} onChange={escolher} opcoes={[['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias'], ['outro', 'Datas']]} />
      </div>
      {preset === 'outro' && (
        <div className="grid grid-cols-2 gap-3 sm:max-w-md">
          <label className="flex flex-col gap-1 text-xs"><span>De</span><Input type="date" value={desde} max={ate} onChange={(e) => setDesde(e.target.value)} /></label>
          <label className="flex flex-col gap-1 text-xs"><span>Até</span><Input type="date" value={ate} min={desde} onChange={(e) => setAte(e.target.value)} /></label>
        </div>
      )}
      {desde > ate && <Mensagens erro="A data inicial não pode ser depois da final." />}
      <p className="text-xs text-muted-foreground">
        {ambiente === 'REAL' ? 'Só conversas de clientes reais.' : 'Só conversas do número de teste.'} Os dois nunca se misturam. Período: {brData(desde)} a {brData(ate)}.
      </p>
      {!r && desde <= ate && <Vazio>Carregando…</Vazio>}
      {r && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Numero rotulo="Momentos de link" valor={r.totais.momentos} apoio="sequências enviadas" />
            <Numero rotulo="Cartões enviados" valor={r.totais.cartoes} />
            <Numero rotulo="Modelos pedidos sem página" valor={r.totais.lacunas} tom={r.totais.lacunas ? 'aviso' : undefined} />
            <Numero rotulo="Falhas de envio" valor={r.totais.falhas} tom={r.totais.falhas ? 'alerta' : undefined} />
          </div>
          {vazio && <Vazio>Nenhum link no período.</Vazio>}
          <div className="grid gap-4 lg:grid-cols-2">
            <Painel titulo="Por momento">
              <ul className="text-sm">{MOMENTOS.map(([k, nome]) => {
                const m = r.porMomento.find((x) => x.momento === k);
                return linha(k, nome, `${m?.momentos ?? 0} momento(s) · ${m?.cartoes ?? 0} cartão(ões)`);
              })}</ul>
            </Painel>
            <Painel titulo="Por modelo (enviados)">
              {r.porChave.length === 0 ? <p className="text-sm text-muted-foreground">Nada enviado no período.</p>
                : <ul className="text-sm">{r.porChave.map((c) => linha(c.chave, c.nome, <>{c.enviadas} enviado(s){c.falhas > 0 && <span className="text-red-700 dark:text-red-400"> · {c.falhas} falha(s)</span>}</>))}</ul>}
            </Painel>
            <Painel titulo="Modelos pedidos sem página (mais pedidos primeiro)">
              {r.lacunas.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum modelo ficou sem página no período.</p>
                : <ul className="text-sm">{r.lacunas.map((c) => linha(c.chave, c.nome, `${c.quantidade} pedido(s)`))}</ul>}
              <p className="mt-2 text-xs text-muted-foreground">É a lista do que falta no site (ou no cadastro) para o robô poder mandar.</p>
            </Painel>
            <Painel titulo="Falhas">
              {r.porChave.every((c) => !c.falhas) ? <p className="text-sm text-muted-foreground">Nenhuma falha de envio no período.</p>
                : <ul className="text-sm">{r.porChave.filter((c) => c.falhas).map((c) => linha(c.chave, c.nome, `${c.falhas} falha(s)`))}</ul>}
            </Painel>
          </div>
          <p className="text-xs text-muted-foreground">Mostra quantos links saíram. Visitas por modelo ficam no site; não ligamos clique a pessoa.</p>
        </>
      )}
    </div>
  );
}

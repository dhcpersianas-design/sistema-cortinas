'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Copy, Pencil, Plus, RotateCcw, Trash2, UserPlus, WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { classeTextarea, Mensagens } from '@/components/cadastro/campos';
import { avisar } from '@/components/aviso-flutuante';
import { classeBotaoWhatsapp, IconeWhatsapp } from '@/components/icones-acao';
import { api } from '@/lib/cliente';
import { cn } from '@/lib/utils';
import {
  linkWhatsappMensagem, numeroWhatsapp, preencherMensagem, saudacaoAgora, VARIAVEIS, type VariaveisMensagem,
} from '@/lib/mensagens-rapidas';

/**
 * MENSAGENS RÁPIDAS (Gabriel, 01/12/2026). Cliente chega pelo WhatsApp (anúncio) e ninguém pode atender
 * na hora: mensagens prontas, numeradas na ordem de envio. 1 toque copia ou abre o WhatsApp com o texto.
 * - Nome e WhatsApp do cliente são opcionais: o nome entra no {nome}; sem número, o WhatsApp pede o contato.
 * - Cada mensagem enviada fica marcada para aquele número (no aparelho), para saber qual é a próxima,
 *   mesmo voltando dias depois para o lembrete.
 * - Funciona sem internet: a lista fica guardada no aparelho (e o service worker guarda a resposta da API).
 * - Só o administrador cria, edita, reordena e exclui.
 */

type Mensagem = { id: string; ordem: number; titulo: string; texto: string };
type Dados = { mensagens: Mensagem[]; variaveis: { loja: string; instagram: string; vendedor: string }; editar: boolean };
type Rascunho = { id?: string; titulo: string; texto: string };

const CHAVE_DADOS = (u: string) => `mensagens-rapidas:${u}`;
const CHAVE_CLIENTE = 'mensagens-rapidas:cliente';
const CHAVE_ENVIADAS = 'mensagens-rapidas:enviadas';
const MAX_CONTATOS = 60;

function ler<T>(chave: string): T | null {
  try { return JSON.parse(localStorage.getItem(chave) ?? 'null') as T | null; } catch { return null; }
}
function gravar(chave: string, valor: unknown) {
  try { localStorage.setItem(chave, JSON.stringify(valor)); } catch { /* sem armazenamento: vale só nesta tela */ }
}

/** Enviadas por contato: { "5541988375657": { ids: [...], em: "<ISO>" } }. Guarda os 60 mais recentes. */
type Enviadas = Record<string, { ids: string[]; em: string }>;
const contatoDe = (telefone: string) => numeroWhatsapp(telefone) ?? 'sem-numero';

async function copiarTexto(texto: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(texto); return true; } catch { /* navegador antigo: tenta do jeito antigo */ }
  try {
    const t = document.createElement('textarea');
    t.value = texto; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select(); t.setSelectionRange(0, texto.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(t);
    return ok;
  } catch { return false; }
}

export function MensagensRapidas({ usuarioId }: { usuarioId: string }) {
  const [dados, setDados] = useState<Dados | null>(null);
  const [semInternet, setSemInternet] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [nome, setNome] = useState('');
  const [telefone, setTelefone] = useState('');
  const [enviadas, setEnviadas] = useState<Enviadas>({});
  const [organizando, setOrganizando] = useState(false);
  const [editando, setEditando] = useState<Rascunho | null>(null);
  const [excluir, setExcluir] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [saudacao, setSaudacao] = useState('Olá');

  const guardar = useCallback((d: Dados) => { setDados(d); gravar(CHAVE_DADOS(usuarioId), d); }, [usuarioId]);

  useEffect(() => {
    const local = ler<Dados>(CHAVE_DADOS(usuarioId));
    if (local) setDados(local);
    const cli = ler<{ nome: string; telefone: string }>(CHAVE_CLIENTE);
    if (cli) { setNome(cli.nome ?? ''); setTelefone(cli.telefone ?? ''); }
    setEnviadas(ler<Enviadas>(CHAVE_ENVIADAS) ?? {});
    setSaudacao(saudacaoAgora());
    api<Dados>('/api/mensagens-rapidas')
      .then((d) => { guardar(d); setSemInternet(false); })
      .catch((e) => { if (local) setSemInternet(true); else setErro((e as Error).message); });
  }, [usuarioId, guardar]);

  useEffect(() => { gravar(CHAVE_CLIENTE, { nome, telefone }); }, [nome, telefone]);

  const contato = contatoDe(telefone);
  const enviadasAgora = useMemo(() => new Set(enviadas[contato]?.ids ?? []), [enviadas, contato]);
  const variaveis: VariaveisMensagem = useMemo(() => ({
    nome, saudacao, vendedor: dados?.variaveis.vendedor ?? '', loja: dados?.variaveis.loja ?? '', instagram: dados?.variaveis.instagram ?? '',
  }), [nome, saudacao, dados]);
  const mensagens = dados?.mensagens ?? [];
  const proxima = mensagens.find((m) => !enviadasAgora.has(m.id))?.id ?? null;
  const telefoneInvalido = telefone.trim() !== '' && !numeroWhatsapp(telefone);

  function marcar(id: string) {
    setEnviadas((atual) => {
      const ids = [...new Set([...(atual[contato]?.ids ?? []), id])];
      const novo: Enviadas = { ...atual, [contato]: { ids, em: new Date().toISOString() } };
      const recentes = Object.entries(novo).sort((a, b) => b[1].em.localeCompare(a[1].em)).slice(0, MAX_CONTATOS);
      const final = Object.fromEntries(recentes);
      gravar(CHAVE_ENVIADAS, final);
      return final;
    });
  }
  function recomecar() {
    setEnviadas((atual) => { const { [contato]: _, ...resto } = atual; gravar(CHAVE_ENVIADAS, resto); return resto; });
  }
  function novoCliente() { setNome(''); setTelefone(''); }

  async function copiar(m: Mensagem) {
    if (await copiarTexto(preencherMensagem(m.texto, variaveis))) {
      marcar(m.id);
      avisar(`Mensagem ${m.ordem} copiada. Cole na conversa do cliente.`);
    } else {
      setErro('Não consegui copiar. Segure o dedo sobre o texto para copiar.');
    }
  }

  // --- Administrador: criar, editar, reordenar e excluir (precisa de internet) ---
  async function salvar() {
    if (!editando) return;
    setSalvando(true); setErro(null);
    try {
      const corpo = { titulo: editando.titulo, texto: editando.texto };
      const r = editando.id
        ? await api<{ mensagens: Mensagem[] }>(`/api/mensagens-rapidas/${editando.id}`, { method: 'PUT', corpo })
        : await api<{ mensagens: Mensagem[] }>('/api/mensagens-rapidas', { method: 'POST', corpo });
      if (dados) guardar({ ...dados, mensagens: r.mensagens });
      avisar(editando.id ? 'Mensagem salva' : 'Mensagem criada');
      setEditando(null);
    } catch (e) { setErro(offline(e)); } finally { setSalvando(false); }
  }
  async function mover(i: number, para: number) {
    if (!dados || para < 0 || para >= mensagens.length) return;
    const nova = [...mensagens];
    const [m] = nova.splice(i, 1);
    nova.splice(para, 0, m!);
    const antes = dados;
    guardar({ ...dados, mensagens: nova.map((x, k) => ({ ...x, ordem: k + 1 })) });
    try {
      const r = await api<{ mensagens: Mensagem[] }>('/api/mensagens-rapidas/ordem', { method: 'PUT', corpo: { ids: nova.map((x) => x.id) } });
      guardar({ ...antes, mensagens: r.mensagens });
    } catch (e) { guardar(antes); setErro(offline(e)); }
  }
  async function apagar(id: string) {
    if (!dados) return;
    setErro(null);
    try {
      const r = await api<{ mensagens: Mensagem[] }>(`/api/mensagens-rapidas/${id}`, { method: 'DELETE' });
      guardar({ ...dados, mensagens: r.mensagens });
      avisar('Mensagem excluída');
    } catch (e) { setErro(offline(e)); } finally { setExcluir(null); }
  }
  const offline = (e: unknown) => (navigator.onLine ? (e as Error).message : 'Sem internet: para mudar as mensagens, conecte-se. Enviar funciona normalmente.');

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Mensagens rápidas</h1>
          <p className="text-sm text-muted-foreground">Para o cliente que chega no WhatsApp quando você está ocupado. Envie na ordem dos números.</p>
        </div>
        {dados?.editar && !editando && (
          <div className="flex gap-2">
            <Button variant={organizando ? 'default' : 'outline'} onClick={() => setOrganizando(!organizando)}>
              {organizando ? <><Check className="size-4" aria-hidden /> Pronto</> : <><Pencil className="size-4" aria-hidden /> Editar mensagens</>}
            </Button>
            {organizando && <Button onClick={() => { setEditando({ titulo: '', texto: '' }); setErro(null); }}><Plus className="size-4" aria-hidden /> Nova</Button>}
          </div>
        )}
      </div>

      {semInternet && (
        <p className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm text-muted-foreground">
          <WifiOff className="size-4 shrink-0" aria-hidden /> Sem internet: usando as mensagens guardadas no aparelho.
        </p>
      )}
      <Mensagens erro={erro} />

      {!organizando && (
        <Card>
          <CardContent className="grid gap-3 pt-5 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mr-nome">Nome do cliente (opcional)</Label>
              <Input id="mr-nome" value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Maria" autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mr-tel">WhatsApp do cliente (opcional)</Label>
              <Input id="mr-tel" type="tel" inputMode="tel" value={telefone} onChange={(e) => setTelefone(e.target.value)} placeholder="(41) 99999-9999" autoComplete="off" />
            </div>
            <Button variant="outline" onClick={novoCliente} disabled={!nome && !telefone}><UserPlus className="size-4" aria-hidden /> Novo cliente</Button>
            <p className={cn('text-xs sm:col-span-3', telefoneInvalido ? 'text-destructive' : 'text-muted-foreground')}>
              {telefoneInvalido
                ? 'Número incompleto: confira o DDD e o número. Sem número certo, o WhatsApp pede para escolher o contato.'
                : telefone.trim()
                  ? 'O botão WhatsApp abre a conversa deste número com o texto pronto.'
                  : 'Sem número, o botão WhatsApp pede para escolher o contato. Se a conversa já está aberta, use Copiar e cole lá.'}
            </p>
          </CardContent>
        </Card>
      )}

      {editando && (
        <EditorMensagem r={editando} mudar={setEditando} variaveis={{ ...variaveis, nome: variaveis.nome || 'Maria' }} salvando={salvando} onSalvar={salvar} onCancelar={() => { setEditando(null); setErro(null); }} />
      )}

      {dados === null ? (!erro && <p className="text-sm text-muted-foreground">Carregando…</p>) : mensagens.length === 0 ? (
        <p className="rounded-lg border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
          Nenhuma mensagem ainda.{dados.editar ? <> Toque em <strong>Editar mensagens</strong> e depois em <strong>Nova</strong>.</> : ' Peça ao administrador para cadastrar.'}
        </p>
      ) : (
        <>
          {!organizando && enviadasAgora.size > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
              <span>{enviadasAgora.size} de {mensagens.length} enviadas {telefone.trim() && !telefoneInvalido ? 'para este número' : 'nesta conversa'}.</span>
              <Button variant="ghost" size="sm" onClick={recomecar}><RotateCcw className="size-4" aria-hidden /> Recomeçar</Button>
            </div>
          )}
          <ol className="flex flex-col gap-3">
            {mensagens.map((m, i) => {
              const texto = preencherMensagem(m.texto, variaveis);
              const enviada = enviadasAgora.has(m.id);
              const ehProxima = !organizando && m.id === proxima;
              return (
                <li key={m.id}>
                  <Card className={cn('transition-opacity', enviada && !organizando && 'opacity-70', ehProxima && 'border-primary/60 shadow-marca')}>
                    <CardContent className="flex gap-3 pt-5">
                      <span
                        className={cn('flex size-9 shrink-0 items-center justify-center rounded-full text-base font-bold', enviada && !organizando ? 'bg-muted text-muted-foreground' : 'faixa-marca text-white')}
                        aria-label={`Mensagem ${m.ordem}`}
                      >
                        {enviada && !organizando ? <Check className="size-5" aria-hidden /> : m.ordem}
                      </span>
                      <div className="flex min-w-0 flex-1 flex-col gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="font-semibold">{m.titulo}</h2>
                          {ehProxima && <span className="rounded-full bg-primary/15 px-2 py-0.5 text-xs font-semibold text-primary">Próxima</span>}
                          {enviada && !organizando && <span className="text-xs text-muted-foreground">Enviada</span>}
                        </div>
                        <p className="whitespace-pre-wrap break-words rounded-lg bg-muted/60 px-3 py-2 text-sm leading-relaxed">{texto}</p>
                        {organizando ? (
                          excluir === m.id ? (
                            <div className="flex flex-wrap items-center gap-2 text-sm">
                              <span>Excluir a mensagem {m.ordem}?</span>
                              <Button size="sm" variant="destructive" onClick={() => apagar(m.id)}>Excluir</Button>
                              <Button size="sm" variant="outline" onClick={() => setExcluir(null)}>Cancelar</Button>
                            </div>
                          ) : (
                            <div className="flex flex-wrap gap-2">
                              <Button size="sm" variant="outline" onClick={() => mover(i, i - 1)} disabled={i === 0} aria-label={`Subir a mensagem ${m.ordem}`}><ArrowUp className="size-4" aria-hidden /></Button>
                              <Button size="sm" variant="outline" onClick={() => mover(i, i + 1)} disabled={i === mensagens.length - 1} aria-label={`Descer a mensagem ${m.ordem}`}><ArrowDown className="size-4" aria-hidden /></Button>
                              <Button size="sm" variant="outline" onClick={() => { setEditando({ id: m.id, titulo: m.titulo, texto: m.texto }); setErro(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
                                <Pencil className="size-4" aria-hidden /> Editar
                              </Button>
                              <Button size="sm" variant="outline" onClick={() => setExcluir(m.id)} className="text-destructive"><Trash2 className="size-4" aria-hidden /> Excluir</Button>
                            </div>
                          )
                        ) : (
                          <div className="grid grid-cols-2 gap-2 sm:flex">
                            <Button variant="outline" onClick={() => copiar(m)}><Copy className="size-4" aria-hidden /> Copiar</Button>
                            <Button asChild className={classeBotaoWhatsapp}>
                              <a href={linkWhatsappMensagem(telefone, texto)} target="_blank" rel="noopener noreferrer" onClick={() => marcar(m.id)}>
                                <IconeWhatsapp /> WhatsApp
                              </a>
                            </Button>
                          </div>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </div>
  );
}

function EditorMensagem({ r, mudar, variaveis, salvando, onSalvar, onCancelar }: {
  r: Rascunho; mudar: (r: Rascunho) => void; variaveis: VariaveisMensagem; salvando: boolean; onSalvar: () => void; onCancelar: () => void;
}) {
  const campoTexto = useRef<HTMLTextAreaElement>(null);
  function inserir(chave: string) {
    const el = campoTexto.current;
    const marca = `{${chave}}`;
    const ini = el?.selectionStart ?? r.texto.length;
    const fim = el?.selectionEnd ?? r.texto.length;
    mudar({ ...r, texto: r.texto.slice(0, ini) + marca + r.texto.slice(fim) });
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(ini + marca.length, ini + marca.length); });
  }
  return (
    <Card>
      <CardContent className="flex flex-col gap-4 pt-5">
        <h2 className="text-base font-semibold">{r.id ? 'Editar mensagem' : 'Nova mensagem (entra no fim da sequência)'}</h2>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mr-titulo">Título</Label>
          <Input id="mr-titulo" value={r.titulo} maxLength={60} onChange={(e) => mudar({ ...r, titulo: e.target.value })} placeholder="Ex.: Boas-vindas" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mr-texto">Texto</Label>
          <textarea id="mr-texto" ref={campoTexto} rows={7} maxLength={1500} className={classeTextarea} value={r.texto} onChange={(e) => mudar({ ...r, texto: e.target.value })} placeholder="Oi, {nome}! Tudo bem?" />
          <span className="text-xs text-muted-foreground">{r.texto.length}/1500. Toque para colocar no texto:</span>
          <div className="flex flex-wrap gap-2">
            {VARIAVEIS.map((v) => (
              <button key={v.chave} type="button" onClick={() => inserir(v.chave)} className="rounded-full border bg-card px-3 py-1 text-xs hover:border-primary/40 hover:bg-accent" title={v.rotulo}>
                <span className="font-semibold text-primary">{`{${v.chave}}`}</span> <span className="text-muted-foreground">{v.rotulo}</span>
              </button>
            ))}
          </div>
        </div>
        {r.texto.trim() && (
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Como o cliente recebe</span>
            <p className="whitespace-pre-wrap break-words rounded-lg bg-muted/60 px-3 py-2 text-sm leading-relaxed">{preencherMensagem(r.texto, variaveis)}</p>
          </div>
        )}
        <div className="flex gap-2">
          <Button onClick={onSalvar} disabled={salvando || !r.titulo.trim() || !r.texto.trim()}>{salvando ? 'Salvando…' : 'Salvar'}</Button>
          <Button variant="outline" onClick={onCancelar}>Cancelar</Button>
        </div>
      </CardContent>
    </Card>
  );
}

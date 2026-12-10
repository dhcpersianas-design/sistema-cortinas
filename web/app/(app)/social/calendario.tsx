'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, ImagePlus, Plus, Send, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Mensagens, classeSelect, classeTextarea } from '@/components/cadastro/campos';
import { avisar } from '@/components/aviso-flutuante';
import { cn } from '@/lib/utils';
import {
  api, copiar, corStatus, dataBR, enviarArquivo, FORMATOS, hojeISO, nomeRede, nomeStatus, REDES, STATUS, tamanhoBR, urlArquivo,
  type Arquivo, type Campanha, type Postagem, type Status,
} from './comum';

/**
 * SOCIAL MÍDIA — CALENDÁRIO DE POSTAGENS (Gabriel, 09/12/2026).
 * O Social Mídia monta o pacote (arquivos + legenda + data e horário) e envia ao Presidente, que sobe no feed e marca "Publicado".
 * Status: Ideia -> Em produção -> Aprovado -> Enviado ao Presidente -> Publicado (só o Presidente). Precisa de internet.
 */
type Form = {
  id?: string; titulo: string; rede: string; formato: string; dataPostagem: string; horario: string; legenda: string; observacao: string;
  campanhaId: string; arquivos: Arquivo[]; status?: Status;
};
const vazio = (data = ''): Form => ({ titulo: '', rede: 'INSTAGRAM', formato: 'FOTO', dataPostagem: data, horario: '', legenda: '', observacao: '', campanhaId: '', arquivos: [] });
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const mesDe = (iso: string) => iso.slice(0, 7);
const somarMes = (m: string, n: number) => { const [a, b] = m.split('-').map(Number) as [number, number]; const d = new Date(a, b - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

export function Calendario({ podeEditar, podePublicar }: { podeEditar: boolean; podePublicar: boolean }) {
  const [mes, setMes] = useState(mesDe(hojeISO()));
  const [posts, setPosts] = useState<Postagem[]>([]);
  const [semData, setSemData] = useState<Postagem[]>([]);
  const [filtro, setFiltro] = useState<'' | Status>('');
  const [erro, setErro] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [campanhas, setCampanhas] = useState<Campanha[]>([]);
  const [carregando, setCarregando] = useState(true);

  const carregar = useCallback(async () => {
    setErro(null);
    const [a, m] = mes.split('-').map(Number) as [number, number];
    const ultimo = new Date(a, m, 0).getDate();
    try {
      const f = filtro ? `&status=${filtro}` : '';
      const r = await api<{ postagens: Postagem[] }>(`/api/social/postagens?de=${mes}-01&ate=${mes}-${String(ultimo).padStart(2, '0')}${f}`);
      setPosts(r.postagens.filter((p) => p.dataPostagem?.startsWith(mes)));
      setSemData(r.postagens.filter((p) => !p.dataPostagem));
    } catch (e) { setErro((e as Error).message); } finally { setCarregando(false); }
  }, [mes, filtro]);
  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => { api<{ campanhas: Campanha[] }>('/api/social/campanhas').then((r) => setCampanhas(r.campanhas)).catch(() => {}); }, []);

  const porDia = useMemo(() => {
    const m = new Map<string, Postagem[]>();
    for (const p of posts) m.set(p.dataPostagem!, [...(m.get(p.dataPostagem!) ?? []), p]);
    return m;
  }, [posts]);

  const grade = useMemo(() => {
    const [a, m] = mes.split('-').map(Number) as [number, number];
    const primeiro = new Date(a, m - 1, 1).getDay();
    const dias = new Date(a, m, 0).getDate();
    return [...Array<null>(primeiro).fill(null), ...Array.from({ length: dias }, (_, i) => `${mes}-${String(i + 1).padStart(2, '0')}`)];
  }, [mes]);

  async function abrir(id: string) {
    setErro(null);
    try {
      const { postagem: p } = await api<{ postagem: Postagem }>(`/api/social/postagens/${id}`);
      setForm({
        id: p.id, titulo: p.titulo, rede: p.rede, formato: p.formato, dataPostagem: p.dataPostagem ?? '', horario: p.horario ?? '', legenda: p.legenda,
        observacao: p.observacao, campanhaId: p.campanhaId ?? '', arquivos: p.arquivos ?? [], status: p.status,
      });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) { setErro((e as Error).message); }
  }

  const lista = (p: Postagem) => (
    <button key={p.id} type="button" onClick={() => void abrir(p.id)} className={cn('flex w-full items-center gap-3 rounded-lg border p-2 text-left hover:bg-muted/50')}>
      {p.capaId ? <img src={urlArquivo(p.capaId, true)} alt="" className="size-12 shrink-0 rounded-md object-cover" /> : <div className="grid size-12 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"><ImagePlus className="size-5" /></div>}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium sm:truncate">{p.titulo}</p>
        <p className="text-xs text-muted-foreground sm:truncate">{nomeRede(p.rede)} · {dataBR(p.dataPostagem)}{p.horario ? ` às ${p.horario}` : ''}</p>
        <Badge className={cn('mt-1 border-transparent sm:hidden', corStatus(p.status))}>{nomeStatus(p.status)}</Badge>
      </div>
      <Badge className={cn('hidden shrink-0 border-transparent sm:inline-flex', corStatus(p.status))}>{nomeStatus(p.status)}</Badge>
    </button>
  );

  const hoje = hojeISO();
  return (
    <div className="entrar space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Calendário de postagens</h1>
          <p className="text-sm text-muted-foreground">Organize o que vai para o Instagram, o Facebook e o status do WhatsApp. Precisa de internet.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {podeEditar && <Button onClick={() => { setErro(null); setForm(vazio()); }}><Plus className="size-4" /> Nova postagem</Button>}
          <Link href="/social/pacotes"><Button variant="outline"><Send className="size-4" /> Pacotes do Presidente</Button></Link>
        </div>
      </div>
      <Mensagens erro={erro} />

      {form && <Editor key={form.id ?? 'novo'} inicial={form} campanhas={campanhas} podeEditar={podeEditar} podePublicar={podePublicar}
        onFechar={() => setForm(null)} onSalvo={() => { setForm(null); void carregar(); }} onErro={setErro} />}

      <Card>
        <CardContent className="space-y-3 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <Button variant="outline" size="sm" aria-label="Mês anterior" onClick={() => setMes(somarMes(mes, -1))}><ChevronLeft className="size-4" /></Button>
              <h2 className="min-w-36 text-center font-semibold">{MESES[Number(mes.slice(5)) - 1]} de {mes.slice(0, 4)}</h2>
              <Button variant="outline" size="sm" aria-label="Próximo mês" onClick={() => setMes(somarMes(mes, 1))}><ChevronRight className="size-4" /></Button>
              <Button variant="ghost" size="sm" onClick={() => setMes(mesDe(hoje))}>Hoje</Button>
            </div>
            <select aria-label="Filtrar por status" className={cn(classeSelect, 'sm:w-52')} value={filtro} onChange={(e) => setFiltro(e.target.value as '' | Status)}>
              <option value="">Todos os status</option>
              {STATUS.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
            </select>
          </div>

          <div className="hidden md:block">
            <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border bg-border text-xs">
              {DIAS.map((d) => <div key={d} className="bg-muted px-2 py-1 text-center font-medium text-muted-foreground">{d}</div>)}
              {grade.map((d, i) => (
                <div key={d ?? `v${i}`} className={cn('min-h-24 bg-card p-1', !d && 'bg-muted/40')}>
                  {d && (
                    <>
                      <div className="flex items-center justify-between">
                        <span className={cn('grid size-5 place-items-center rounded-full text-[11px]', d === hoje && 'bg-primary text-primary-foreground')}>{Number(d.slice(8))}</span>
                        {podeEditar && <button type="button" aria-label={`Nova postagem em ${dataBR(d)}`} className="rounded p-0.5 text-muted-foreground hover:bg-muted" onClick={() => setForm(vazio(d))}><Plus className="size-3" /></button>}
                      </div>
                      <div className="mt-1 space-y-1">
                        {(porDia.get(d) ?? []).map((p) => (
                          <button key={p.id} type="button" onClick={() => void abrir(p.id)} title={`${p.titulo} (${nomeStatus(p.status)})`}
                            className={cn('block w-full truncate rounded px-1 py-0.5 text-left text-[11px] font-medium', corStatus(p.status))}>
                            {p.horario ? `${p.horario} ` : ''}{p.titulo}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2 md:hidden">
            {carregando ? <p className="text-sm text-muted-foreground">Carregando…</p> : posts.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma postagem datada neste mês.</p> : posts.map(lista)}
          </div>
        </CardContent>
      </Card>

      {semData.length > 0 && (
        <Card>
          <CardContent className="space-y-2 pt-4">
            <h2 className="font-semibold">Ideias e postagens sem data</h2>
            {semData.map(lista)}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Editor({ inicial, campanhas, podeEditar, podePublicar, onFechar, onSalvo, onErro }: {
  inicial: Form; campanhas: Campanha[]; podeEditar: boolean; podePublicar: boolean; onFechar: () => void; onSalvo: () => void; onErro: (e: string | null) => void;
}) {
  const [f, setF] = useState<Form>(inicial);
  const [salvando, setSalvando] = useState(false);
  const [escolher, setEscolher] = useState(false);
  const [banco, setBanco] = useState<Arquivo[]>([]);
  const [pct, setPct] = useState<number | null>(null);
  const entrada = useRef<HTMLInputElement>(null);
  const lerSo = !podeEditar || (f.status === 'PUBLICADO' && !podePublicar);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));

  useEffect(() => { if (escolher) api<{ arquivos: Arquivo[] }>('/api/social/arquivos').then((r) => setBanco(r.arquivos)).catch((e: Error) => onErro(e.message)); }, [escolher, onErro]);

  const corpo = () => ({
    titulo: f.titulo, rede: f.rede, formato: f.formato, dataPostagem: f.dataPostagem || null, horario: f.horario || null, legenda: f.legenda,
    observacao: f.observacao, campanhaId: f.campanhaId || null, arquivos: f.arquivos.map((a) => a.id),
  });
  async function salvar(): Promise<string | null> {
    setSalvando(true); onErro(null);
    try {
      if (f.id) {
        const r = await api<{ postagem: { id: string }; voltouParaProducao: boolean }>(`/api/social/postagens/${f.id}`, { method: 'PUT', corpo: corpo() });
        avisar(r.voltouParaProducao ? 'Salvo. Como já estava com o Presidente, voltou para "Em produção".' : 'Postagem salva.');
        return r.postagem.id;
      }
      const r = await api<{ postagem: { id: string } }>('/api/social/postagens', { method: 'POST', corpo: corpo() });
      avisar('Postagem criada.');
      return r.postagem.id;
    } catch (e) { onErro((e as Error).message); return null; } finally { setSalvando(false); }
  }
  async function mudarStatus(status: Status) {
    const id = await salvar();
    if (!id) return;
    try {
      await api(`/api/social/postagens/${id}/status`, { method: 'POST', corpo: { status } });
      avisar(`Marcada como "${nomeStatus(status)}".`);
      onSalvo();
    } catch (e) { onErro((e as Error).message); }
  }
  async function excluir() {
    if (!f.id || !window.confirm('Excluir esta postagem? Os arquivos continuam no banco de conteúdo.')) return;
    try { await api(`/api/social/postagens/${f.id}`, { method: 'DELETE' }); avisar('Postagem excluída.'); onSalvo(); } catch (e) { onErro((e as Error).message); }
  }
  async function subir(lista: FileList | null) {
    if (!lista?.length) return;
    onErro(null);
    for (const arq of Array.from(lista)) {
      try {
        setPct(0);
        const a = await enviarArquivo(arq, { produto: '', ambiente: '' }, setPct);
        setF((x) => ({ ...x, arquivos: [...x.arquivos, a] }));
      } catch (e) { onErro(`${arq.name}: ${(e as Error).message}`); }
    }
    setPct(null);
    if (entrada.current) entrada.current.value = '';
  }

  const atual = f.status ? STATUS.findIndex((s) => s.id === f.status) : -1;
  const proximo = !f.status ? null : STATUS[atual + 1];
  const podeAvancar = proximo && (proximo.id !== 'PUBLICADO' || podePublicar);
  const campo = (rotulo: string, el: React.ReactNode) => <div className="space-y-1"><Label>{rotulo}</Label>{el}</div>;

  return (
    <Card>
      <CardContent className="space-y-3 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{f.id ? 'Postagem' : 'Nova postagem'}</h2>
          {f.status && <Badge className={cn('border-transparent', corStatus(f.status))}>{nomeStatus(f.status)}</Badge>}
        </div>
        {lerSo && <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">Somente consulta.</p>}
        <fieldset disabled={lerSo} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {campo('Título (só interno)', <Input value={f.titulo} onChange={(e) => set('titulo', e.target.value)} placeholder="Ex.: Cortina Wave na sala" />)}
            {campo('Rede', <select className={classeSelect} value={f.rede} onChange={(e) => set('rede', e.target.value)}>{REDES.map((r) => <option key={r.id} value={r.id}>{r.nome}</option>)}</select>)}
            {campo('Formato', <select className={classeSelect} value={f.formato} onChange={(e) => set('formato', e.target.value)}>{FORMATOS.map((r) => <option key={r.id} value={r.id}>{r.nome}</option>)}</select>)}
            {campo('Campanha', <select className={classeSelect} value={f.campanhaId} onChange={(e) => set('campanhaId', e.target.value)}><option value="">Nenhuma</option>{campanhas.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select>)}
            {campo('Data de postagem', <Input type="date" value={f.dataPostagem} onChange={(e) => set('dataPostagem', e.target.value)} />)}
            {campo('Horário', <Input type="time" value={f.horario} onChange={(e) => set('horario', e.target.value)} />)}
          </div>
          {campo('Legenda', <textarea className={cn(classeTextarea, 'min-h-32')} value={f.legenda} maxLength={5000} onChange={(e) => set('legenda', e.target.value)} placeholder="Texto que o Presidente vai copiar e colar" />)}
          {campo('Observação para o Presidente (opcional)', <textarea className={classeTextarea} value={f.observacao} maxLength={2000} onChange={(e) => set('observacao', e.target.value)} />)}

          <div className="space-y-2">
            <Label>Arquivos do pacote ({f.arquivos.length})</Label>
            {f.arquivos.length > 0 && (
              <ul className="grid gap-2 sm:grid-cols-2">
                {f.arquivos.map((a) => (
                  <li key={a.id} className="flex items-center gap-2 rounded-lg border p-2 text-sm">
                    {a.tipo === 'FOTO' ? <img src={urlArquivo(a.id, true)} alt="" className="size-10 rounded object-cover" /> : <div className="grid size-10 place-items-center rounded bg-muted text-[10px] font-bold">{a.extensao.toUpperCase()}</div>}
                    <span className="min-w-0 flex-1 truncate">{a.nome}<span className="block text-xs text-muted-foreground">{tamanhoBR(a.tamanho)}</span></span>
                    {!lerSo && <button type="button" aria-label={`Tirar ${a.nome} do pacote`} className="rounded p-1 text-muted-foreground hover:bg-muted" onClick={() => set('arquivos', f.arquivos.filter((x) => x.id !== a.id))}><Trash2 className="size-4" /></button>}
                  </li>
                ))}
              </ul>
            )}
            {!lerSo && (
              <div className="flex flex-wrap items-center gap-2">
                <input ref={entrada} type="file" multiple accept=".jpg,.jpeg,.png,.webp,.mp4,.mov,.zip" className="hidden" onChange={(e) => void subir(e.target.files)} />
                <Button type="button" variant="outline" onClick={() => entrada.current?.click()} disabled={pct !== null}><Upload className="size-4" /> {pct === null ? 'Enviar arquivo' : `Enviando… ${pct}%`}</Button>
                <Button type="button" variant="outline" onClick={() => setEscolher((v) => !v)}><ImagePlus className="size-4" /> Escolher do banco</Button>
                <span className="text-xs text-muted-foreground">Foto até 15 MB; vídeo e .zip até 100 MB.</span>
              </div>
            )}
            {escolher && (
              <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border p-2">
                {banco.length === 0 && <p className="text-sm text-muted-foreground">O banco de conteúdo está vazio.</p>}
                {banco.filter((a) => !f.arquivos.some((x) => x.id === a.id)).map((a) => (
                  <button key={a.id} type="button" className="flex w-full items-center gap-2 rounded p-1 text-left text-sm hover:bg-muted" onClick={() => set('arquivos', [...f.arquivos, a])}>
                    {a.tipo === 'FOTO' ? <img src={urlArquivo(a.id, true)} alt="" className="size-8 rounded object-cover" /> : <span className="grid size-8 place-items-center rounded bg-muted text-[9px] font-bold">{a.extensao.toUpperCase()}</span>}
                    <span className="min-w-0 flex-1 truncate">{a.nome}{a.produto || a.ambiente ? ` · ${[a.produto, a.ambiente].filter(Boolean).join(' / ')}` : ''}</span>
                    <Plus className="size-4" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </fieldset>

        <div className="flex flex-wrap gap-2">
          {!lerSo && <Button onClick={async () => { if (await salvar()) onSalvo(); }} disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar'}</Button>}
          {!lerSo && podeAvancar && f.status !== 'PUBLICADO' && proximo.id !== 'PUBLICADO' && (
            <Button variant="outline" disabled={salvando} onClick={() => void mudarStatus(proximo.id)}>Marcar como "{proximo.nome}"</Button>
          )}
          {!lerSo && f.id && f.status === 'ENVIADO' && podePublicar && <Button variant="outline" disabled={salvando} onClick={() => void mudarStatus('PUBLICADO')}>Marcar como "Publicado"</Button>}
          {!lerSo && f.id && f.status && atual > 0 && <Button variant="ghost" disabled={salvando} onClick={() => void mudarStatus(STATUS[atual - 1]!.id)}>Voltar para "{STATUS[atual - 1]!.nome}"</Button>}
          {f.legenda && <Button variant="ghost" onClick={async () => avisar((await copiar(f.legenda)) ? 'Legenda copiada.' : 'Não deu para copiar.')}>Copiar legenda</Button>}
          <Button variant="ghost" onClick={onFechar}>Fechar</Button>
          {!lerSo && f.id && <Button variant="ghost" className="text-destructive" onClick={() => void excluir()}><Trash2 className="size-4" /> Excluir</Button>}
        </div>
      </CardContent>
    </Card>
  );
}

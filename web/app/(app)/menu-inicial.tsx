'use client';
import { useNaoLidasChat } from '@/lib/chat-aviso';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  closestCenter, DndContext, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core';
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Blinds, Building2, CalendarDays, Check, ChartColumn, ChevronLeft, ChevronRight, ClipboardList, DatabaseBackup, ScrollText, Factory, FileText,
  AlignJustify, GripVertical, Layers, LayoutGrid, MessageSquareText, MessagesSquare, Palette, PhoneCall, Star, Truck, UserCog, Users, Wallet, Wrench, HandCoins, CalendarRange, Images, PackageCheck, Target, type LucideIcon,
} from 'lucide-react';
import { api } from '@/lib/cliente';
import { avisar } from '@/components/aviso-flutuante';
import { cn } from '@/lib/utils';

/**
 * Tela inicial do jeito de cada usuário (Gabriel, 30/11/2026):
 * - Estrela no canto de cada menu liga/desliga o favorito. Favorito vai para a seção "Favoritos" no topo.
 * - "Organizar" deixa arrastar os menus (dedo no iPhone ou mouse no PC), como os apps na tela do celular,
 *   ou mover com as setas. Favoritos e demais menus têm ordens separadas.
 * - Fica salvo no aparelho (funciona sem internet) e no servidor (vale em qualquer aparelho). Vale a mais recente.
 */
export type ModuloMenu = { id: string; titulo: string; descricao: string; href: string; icone: keyof typeof ICONES };
export type PreferenciasMenu = { favoritos: string[]; ordem: string[]; atualizadoEm: string };

const ICONES = {
  orcamentos: FileText, agenda: CalendarDays, clientes: Users, pedidos: ClipboardList, compras: Truck,
  instalacoes: Wrench, 'pos-venda': PhoneCall, catalogo: Blinds, modelos: Layers, modelosPersiana: AlignJustify, fornecedores: Factory,
  financeiro: Wallet, relatorios: ChartColumn, equipe: UserCog, logs: ScrollText, backups: DatabaseBackup, 'mensagens-rapidas': MessageSquareText, chat: MessagesSquare,
  'social-calendario': CalendarRange, 'social-conteudo': Images, 'social-pacotes': PackageCheck, 'social-campanhas': Target,
  'servicos-terceirizados': HandCoins, 'configurar-pdf': Palette, empresas: Building2,
} satisfies Record<string, LucideIcon>;

type Guardado = { prefs: PreferenciasMenu; pendente: boolean };
const chave = (usuarioId: string) => `menu-inicial:${usuarioId}`;

function lerLocal(usuarioId: string): Guardado | null {
  try {
    const g = JSON.parse(localStorage.getItem(chave(usuarioId)) ?? 'null') as Guardado | null;
    return g && Array.isArray(g.prefs?.favoritos) && Array.isArray(g.prefs?.ordem) ? g : null;
  } catch { return null; }
}
function gravarLocal(usuarioId: string, g: Guardado) {
  try { localStorage.setItem(chave(usuarioId), JSON.stringify(g)); } catch { /* sem armazenamento: vale só nesta tela */ }
}
const maisNova = (a: PreferenciasMenu | null, b: PreferenciasMenu | null) =>
  !a ? b : !b ? a : Date.parse(a.atualizadoEm) >= Date.parse(b.atualizadoEm) ? a : b;

/** modo 'painel' (Ver. 0.0.68): só os Favoritos ficam à vista; os demais menus vão para "Escolher favoritos" (onde está a estrela). */
export function MenuInicial({ modulos, usuarioId, inicial, modo }: { modulos: ModuloMenu[]; usuarioId: string; inicial: PreferenciasMenu | null; modo?: 'painel' }) {
  const [prefs, setPrefs] = useState<PreferenciasMenu | null>(inicial);
  const [organizando, setOrganizando] = useState(false);
  const enviando = useRef(false);

  const enviar = useCallback(async (p: PreferenciasMenu) => {
    if (enviando.current) return;
    enviando.current = true;
    try {
      const r = await api<{ preferencias: PreferenciasMenu; ignorado?: boolean }>('/api/preferencias/menu', { method: 'PUT', corpo: p });
      // Outro aparelho gravou algo mais novo: fica o do servidor.
      if (r.ignorado) setPrefs(r.preferencias);
      gravarLocal(usuarioId, { prefs: r.ignorado ? r.preferencias : p, pendente: false });
    } catch { /* sem internet: fica pendente e vai quando a conexão voltar */ } finally {
      enviando.current = false;
    }
  }, [usuarioId]);

  // Ao abrir: usa a versão mais recente (aparelho ou servidor). Se a do aparelho não subiu ainda, manda agora.
  useEffect(() => {
    const local = lerLocal(usuarioId);
    const escolhida = maisNova(local?.prefs ?? null, inicial);
    setPrefs(escolhida);
    if (local?.pendente && escolhida === local.prefs) void enviar(local.prefs);
    else if (escolhida) gravarLocal(usuarioId, { prefs: escolhida, pendente: false });
    const voltou = () => { const g = lerLocal(usuarioId); if (g?.pendente) void enviar(g.prefs); };
    window.addEventListener('online', voltou);
    return () => window.removeEventListener('online', voltou);
  }, [usuarioId, inicial, enviar]);

  const porId = useMemo(() => new Map(modulos.map((m) => [m.id, m])), [modulos]);
  const favoritos = (prefs?.favoritos ?? []).filter((id) => porId.has(id));
  const posicao = new Map((prefs?.ordem ?? []).map((id, i) => [id, i]));
  const padrao = new Map(modulos.map((m, i) => [m.id, i]));
  // Menu que ainda não tem posição salva (ex.: menu novo) entra na posição padrão, depois dos já ordenados.
  const demais = modulos.map((m) => m.id).filter((id) => !favoritos.includes(id))
    .sort((a, b) => (posicao.get(a) ?? 1000 + padrao.get(a)!) - (posicao.get(b) ?? 1000 + padrao.get(b)!));

  /** Grava favoritos e ordem. A ordem guarda todos os menus: o que sai dos favoritos volta para o lugar dele. */
  function salvar(fav: string[], resto?: string[]) {
    const anterior = prefs?.ordem.length ? [...prefs.ordem] : [];
    for (const m of modulos) if (!anterior.includes(m.id)) anterior.push(m.id);
    let ordem = anterior;
    if (resto) {
      // Os demais menus trocam de lugar só entre as próprias posições; os favoritos guardam a vaga deles.
      const doResto = new Set(resto);
      let k = 0;
      ordem = anterior.map((id) => (doResto.has(id) ? resto[k++] : id));
    }
    const p: PreferenciasMenu = { favoritos: fav, ordem, atualizadoEm: new Date().toISOString() };
    setPrefs(p);
    gravarLocal(usuarioId, { prefs: p, pendente: true });
    void enviar(p);
  }

  function alternarFavorito(id: string) {
    const nome = porId.get(id)?.titulo ?? 'Menu';
    if (favoritos.includes(id)) {
      salvar(favoritos.filter((f) => f !== id));
      avisar(`${nome} saiu dos favoritos`);
    } else {
      salvar([...favoritos, id]);
      avisar(`${nome} foi para os favoritos, no topo`);
    }
  }

  const mover = (lista: 'fav' | 'resto', de: number, para: number) => {
    const atual = lista === 'fav' ? favoritos : demais;
    if (para < 0 || para >= atual.length || de === para) return;
    const nova = arrayMove(atual, de, para);
    if (lista === 'fav') salvar(nova, demais); else salvar(favoritos, nova);
  };

  return (
    <div className="flex flex-col gap-8">
      <div className={cn('-mb-4 flex items-center justify-between gap-3', modo === 'painel' && 'hidden')}>
        <p className="text-xs text-muted-foreground">
          {organizando ? 'Arraste os menus ou use as setas. Toque em Pronto para terminar.' : 'Toque na estrela para fixar um menu nos Favoritos.'}
        </p>
        {/* Botão Organizar desativado na Ver. 0.0.67 (o menu lateral por categorias já organiza); código mantido.
        <button
          type="button"
          onClick={() => setOrganizando((o) => !o)}
          aria-pressed={organizando}
          className={cn(
            'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors active:scale-95',
            organizando ? 'border-transparent bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
          )}
        >
          {organizando ? <><Check className="size-4" aria-hidden /> Pronto</> : <><LayoutGrid className="size-4" aria-hidden /> Organizar</>}
        </button>
        */}
      </div>

      <Secao titulo="Favoritos" icone={<Star className="size-3.5 fill-[var(--estrela)] text-[var(--estrela)]" aria-hidden />}>
        {favoritos.length ? (
          <Grade ids={favoritos} organizando={organizando} onTrocar={(de, para) => mover('fav', de, para)}>
            {favoritos.map((id, i) => (
              <Card key={id} m={porId.get(id)!} favorito organizando={organizando} indice={i} total={favoritos.length}
                onEstrela={() => alternarFavorito(id)} onMover={(d) => mover('fav', i, i + d)} />
            ))}
          </Grade>
        ) : (
          <p className="rounded-xl border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">
            Nenhum favorito ainda. Toque na estrela <Star className="inline size-4 -translate-y-px" aria-hidden /> de um menu para trazê-lo para cá.
          </p>
        )}
      </Secao>

      {demais.length > 0 && (() => {
        const grade = (
          <Grade ids={demais} organizando={organizando} onTrocar={(de, para) => mover('resto', de, para)}>
            {demais.map((id, i) => (
              <Card key={id} m={porId.get(id)!} favorito={false} organizando={organizando} indice={i} total={demais.length}
                onEstrela={() => alternarFavorito(id)} onMover={(d) => mover('resto', i, i + d)} />
            ))}
          </Grade>
        );
        if (modo === 'painel') {
          return (
            <details className="group rounded-xl border bg-card px-4 py-3">
              <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-sm font-semibold">
                <Star className="size-4 text-[var(--estrela)]" aria-hidden /> Escolher favoritos
                <ChevronRight className="ml-auto size-4 transition-transform group-open:rotate-90" aria-hidden />
              </summary>
              <p className="mb-3 mt-2 text-xs text-muted-foreground">Toque na estrela de um menu para trazê-lo para os Favoritos.</p>
              {grade}
            </details>
          );
        }
        return <Secao titulo={favoritos.length ? 'Demais menus' : 'Menus'}>{grade}</Secao>;
      })()}
    </div>
  );
}

function Secao({ titulo, icone, children }: { titulo: string; icone?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="titulo-secao mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        {icone}{titulo}
      </h2>
      {children}
    </section>
  );
}

function Grade({ ids, organizando, onTrocar, children }: { ids: string[]; organizando: boolean; onTrocar: (de: number, para: number) => void; children: React.ReactNode }) {
  // Mouse: começa a arrastar depois de mexer 5 px. Dedo: segurar um instante (não atrapalha a rolagem da tela).
  const sensores = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  function soltou(e: DragEndEvent) {
    if (!e.over || e.active.id === e.over.id) return;
    onTrocar(ids.indexOf(String(e.active.id)), ids.indexOf(String(e.over.id)));
  }
  const grade = <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">{children}</div>;
  if (!organizando) return grade;
  return (
    <DndContext sensors={sensores} collisionDetection={closestCenter} onDragEnd={soltou}>
      <SortableContext items={ids} strategy={rectSortingStrategy}>{grade}</SortableContext>
    </DndContext>
  );
}

/** Botões dentro do card não começam o arraste (mouse, dedo ou teclado). */
const naoArrastar = {
  onPointerDown: (e: React.SyntheticEvent) => e.stopPropagation(),
  onMouseDown: (e: React.SyntheticEvent) => e.stopPropagation(),
  onTouchStart: (e: React.SyntheticEvent) => e.stopPropagation(),
  onKeyDown: (e: React.SyntheticEvent) => e.stopPropagation(),
};

type PropsCard = {
  m: ModuloMenu; favorito: boolean; organizando: boolean; indice: number; total: number;
  onEstrela: () => void; onMover: (delta: -1 | 1) => void;
};

function Card(p: PropsCard) {
  return p.organizando ? <CardArrastavel {...p} /> : <CardConteudo {...p} />;
}

function CardArrastavel(p: PropsCard) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: p.m.id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn('touch-manipulation', isDragging && 'relative z-20')}
      {...attributes}
      {...listeners}
      aria-roledescription="menu que pode ser movido"
    >
      <CardConteudo {...p} arrastando={isDragging} />
    </div>
  );
}

function CardConteudo({ m, favorito, organizando, indice, total, onEstrela, onMover, arrastando }: PropsCard & { arrastando?: boolean }) {
  const Icone = ICONES[m.icone];
  const naoLidasChat = useNaoLidasChat();
  const bolinha = m.id === 'chat' && naoLidasChat > 0 ? naoLidasChat : 0;
  const miolo = (
    <>
      <span className={cn(
        'flex size-11 shrink-0 items-center justify-center rounded-xl text-[color:var(--marca-1)] transition-colors sm:size-12 dark:text-[color:var(--marca-2)]',
        favorito ? 'bg-[var(--icone-favorito)]' : 'bg-accent',
      )}>
        <Icone className="size-6" aria-hidden />
      </span>
      <span className="min-w-0 flex-1 pr-6">
        <span className="titulo-menu block font-semibold leading-tight">{m.titulo}
          {bolinha > 0 && <span className="ml-2 inline-flex min-w-5 items-center justify-center rounded-full bg-red-600 px-1.5 text-xs font-bold text-white" aria-label={`${bolinha} mensagens não lidas`}>{bolinha > 99 ? '99+' : bolinha}</span>}
        </span>
        <span className="mt-0.5 line-clamp-2 hidden text-sm text-muted-foreground sm:block">{m.descricao}</span>
      </span>
      {!organizando && <ChevronRight className="size-5 shrink-0 self-center text-muted-foreground transition-transform group-hover:translate-x-0.5 max-sm:hidden" aria-hidden />}
    </>
  );
  const base = cn(
    'group flex h-full flex-col items-start gap-3 rounded-xl border p-4 text-card-foreground shadow-sm transition-all sm:flex-row sm:gap-4 sm:p-5',
    favorito ? 'card-favorito' : 'bg-card',
  );
  return (
    <div className={cn('relative h-full', organizando && !arrastando && 'balancar', arrastando && 'scale-[1.04] opacity-95 drop-shadow-xl')}>
      {organizando ? (
        <div className={cn(base, 'cursor-grab select-none border-dashed pb-12 sm:pb-12 active:cursor-grabbing')}>{miolo}</div>
      ) : (
        <Link href={m.href} className={cn(base, 'hover:-translate-y-0.5 hover:shadow-marca active:scale-[0.99]')}>{miolo}</Link>
      )}

      <button
        type="button"
        onClick={onEstrela}
        {...naoArrastar}
        aria-pressed={favorito}
        aria-label={favorito ? `Tirar ${m.titulo} dos favoritos` : `Colocar ${m.titulo} nos favoritos`}
        title={favorito ? 'Tirar dos favoritos' : 'Colocar nos favoritos'}
        className="absolute right-1 top-1 flex size-10 items-center justify-center rounded-full transition-transform hover:bg-muted/70 active:scale-90"
      >
        <Star className={cn('size-5 transition-colors', favorito ? 'fill-[var(--estrela)] text-[var(--estrela)]' : 'text-muted-foreground/70 hover:text-[var(--estrela)]')} aria-hidden />
      </button>

      {organizando && (
        <div className="absolute inset-x-2 bottom-2 flex items-center justify-between">
          <BotaoSeta rotulo={`Mover ${m.titulo} para antes`} desativado={indice === 0} onClick={() => onMover(-1)}><ChevronLeft className="size-4" aria-hidden /></BotaoSeta>
          <GripVertical className="size-4 text-muted-foreground" aria-hidden />
          <BotaoSeta rotulo={`Mover ${m.titulo} para depois`} desativado={indice === total - 1} onClick={() => onMover(1)}><ChevronRight className="size-4" aria-hidden /></BotaoSeta>
        </div>
      )}
    </div>
  );
}

function BotaoSeta({ rotulo, desativado, onClick, children }: { rotulo: string; desativado: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      {...naoArrastar}
      disabled={desativado}
      aria-label={rotulo}
      title={rotulo}
      className="flex size-10 items-center justify-center rounded-full border bg-card sm:size-8 transition-colors hover:bg-muted active:scale-90 disabled:opacity-30"
    >
      {children}
    </button>
  );
}

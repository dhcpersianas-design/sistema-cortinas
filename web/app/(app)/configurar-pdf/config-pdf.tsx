'use client';
import { useEffect, useState } from 'react';
import { Check, Eye, RotateCcw, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Mensagens } from '@/components/cadastro/campos';
import { avisar } from '@/components/aviso-flutuante';
import { api } from '@/lib/cliente';
import { cn } from '@/lib/utils';
import { CabecalhoPagina, Pilulas, Numero, Vazio } from '@/components/pagina';

/**
 * CONFIGURAR PDF (Gabriel, 06/12/2026). Só o administrador.
 * - Layout do PDF da proposta: Atual (o de sempre), Executivo ou Cartões.
 * - Cores com seletor (principal e destaque) e a pergunta "degradê ou cor lisa?".
 * Nada muda nos orçamentos até clicar em "Salvar configuração". "Ver prévia" mostra um PDF de exemplo.
 * (A 2ª empresa independente, outro CNPJ e cadastros próprios, é entrega à parte.)
 */

type Layout = 'ATUAL' | 'EXECUTIVO' | 'CARTOES' | 'FICHA' | 'FORMAL' | 'PREMIUM';
type Efeito = 'LISO' | 'DEGRADE';
type Config = { sigla: string; layout: Layout; corPrincipal: string; corDestaque: string; efeito: Efeito; corEscura?: string | null; corFundo?: string | null };
type Loja = { nome: string; cnpj: string | null; telefone: string | null; email: string | null; instagram: string | null };
type Resposta = { config: Config; loja: Loja; coresPadrao: Record<'EXECUTIVO' | 'CARTOES' | 'FICHA' | 'FORMAL' | 'PREMIUM', { corPrincipal: string; corDestaque: string }> };

const LAYOUTS: { id: Layout; nome: string; descricao: string }[] = [
  { id: 'ATUAL', nome: 'Atual', descricao: 'O PDF de sempre, com a logo' },
  { id: 'EXECUTIVO', nome: 'Executivo', descricao: 'Faixa colorida e itens em tabela' },
  { id: 'CARTOES', nome: 'Cartões', descricao: 'Topo e total em cartões, item com desenho' },
  { id: 'FICHA', nome: 'Ficha técnica', descricao: 'Faixa lateral, tabela enxuta: produto, fixação, medidas e valor' },
  { id: 'FORMAL', nome: 'Proposta formal', descricao: 'Faixas cinza e tabelas finas: produtos, serviços, pagamento e assinatura' },
  { id: 'PREMIUM', nome: 'Proposta Premium', descricao: 'Logo e dados da empresa no topo, tabela completa, resumo financeiro e termo de aceite' },
];

/** Predefinições de cores do layout Premium (neutras: qualquer empresa pode usar). Escura e fundo vazios = calculadas da principal. */
const PREDEFINICOES: { nome: string; cores: Pick<Config, 'corPrincipal' | 'corDestaque' | 'corEscura' | 'corFundo'> }[] = [
  { nome: 'Azul-marinho e dourado', cores: { corPrincipal: '#16365C', corDestaque: '#C5A572', corEscura: null, corFundo: null } },
  { nome: 'Terracota e grafite', cores: { corPrincipal: '#B5412A', corDestaque: '#E8603C', corEscura: '#2A2522', corFundo: '#F7F1EA' } },
  { nome: 'Grafite e lima', cores: { corPrincipal: '#1E2328', corDestaque: '#B7D63A', corEscura: '#1E2328', corFundo: '#F3F5EE' } },
];

/** Sugestões rápidas de cor (o seletor aceita qualquer cor). */
const SUGESTOES = ['#0E3B43', '#1F2937', '#1E3A8A', '#3730A3', '#6D28D9', '#A21CAF', '#BE123C', '#C2410C', '#B8893B', '#4F5D3A', '#047857', '#0F766E'];

export function ConfigPdf() {
  const [r, setR] = useState<Resposta | null>(null);
  const [cfg, setCfg] = useState<Config | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [mudou, setMudou] = useState(false);

  const aplicar = (d: Resposta) => { setR(d); setCfg(d.config); setMudou(false); };
  useEffect(() => { api<Resposta>('/api/config-pdf').then(aplicar).catch((e) => setErro((e as Error).message)); }, []);

  if (!r || !cfg) return erro ? <Mensagens erro={erro} /> : <p className="text-sm text-muted-foreground">Carregando…</p>;

  const mudar = (m: Partial<Config>) => { setCfg({ ...cfg, ...m }); setMudou(true); };

  async function salvar() {
    setSalvando(true); setErro(null);
    try {
      const d = await api<Resposta>('/api/config-pdf', { method: 'PUT', corpo: cfg });
      aplicar(d);
      avisar('Configuração do PDF salva.');
    } catch (e) { setErro((e as Error).message); } finally { setSalvando(false); }
  }

  async function previa() {
    setErro(null);
    // Abre a aba já no clique (o iPhone bloqueia janela aberta depois de esperar a resposta).
    const aba = window.open('', '_blank');
    try {
      const resp = await fetch('/api/config-pdf/previa.pdf', {
        method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(cfg),
      });
      if (!resp.ok) throw new Error(((await resp.json().catch(() => ({}))) as { erro?: string }).erro ?? `Erro ${resp.status}`);
      const url = URL.createObjectURL(await resp.blob());
      if (aba) aba.location.href = url; else window.open(url, '_blank');
    } catch (e) { aba?.close(); setErro((e as Error).message); }
  }

  const trocarLayout = (layout: Layout) => {
    if (layout === 'ATUAL') { mudar({ layout }); return; }
    // Cores ainda no padrão do outro layout (ou nunca mexidas): passam para as cores do layout escolhido.
    const padroes = Object.values(r.coresPadrao);
    const noPadrao = padroes.some((c) => c.corPrincipal === cfg.corPrincipal && c.corDestaque === cfg.corDestaque);
    mudar(noPadrao ? { layout, ...r.coresPadrao[layout] } : { layout });
  };

  const novos = cfg.layout !== 'ATUAL';
  const padrao = cfg.layout === 'ATUAL' ? null : r.coresPadrao[cfg.layout];

  return (
    <div className="space-y-5 pb-24">
      <CabecalhoPagina titulo="Configurar PDF da proposta"
        descricao={<>{[r.loja.nome, r.loja.cnpj && `CNPJ ${r.loja.cnpj}`].filter(Boolean).join(' · ')}<br />Layout, cores e efeito do PDF do orçamento. Nada muda até você clicar em Salvar.</>}
        acoes={<Button type="button" variant="outline" size="sm" className="max-sm:h-10" onClick={previa}><Eye className="size-4" />Ver prévia</Button>} />
      <Mensagens erro={erro} />

      <Card>
        <CardContent className="space-y-4 p-4">
          <div className="space-y-2">
            <Label>Layout</Label>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {LAYOUTS.map((l) => (
                <button
                  key={l.id} type="button" onClick={() => trocarLayout(l.id)} aria-pressed={cfg.layout === l.id}
                  className={cn('overflow-hidden rounded-xl border text-left transition-all', cfg.layout === l.id ? 'border-primary ring-2 ring-primary' : 'hover:border-primary/40')}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/config-pdf/${l.id.toLowerCase()}.jpg`} alt={`Layout ${l.nome}`} className="aspect-[4/3] w-full border-b object-cover object-top" />
                  <span className="flex items-start gap-2 p-2">
                    {cfg.layout === l.id && <Check className="mt-0.5 size-4 shrink-0 text-primary" />}
                    <span><span className="block text-sm font-semibold">{l.nome}</span><span className="block text-xs text-muted-foreground">{l.descricao}</span></span>
                  </span>
                </button>
              ))}
            </div>
            {cfg.layout === 'PREMIUM' && (
              <p className="rounded-lg border bg-muted/40 p-2 text-xs text-muted-foreground">
                <strong>Logo deste layout:</strong> envie em <strong>Empresas</strong>. Tamanho ideal: <strong>900 × 300 px</strong> (horizontal, PNG com fundo transparente) — aparece sozinha, sem repetir o nome.
                Se preferir só o símbolo, use <strong>400 × 400 px</strong> (quadrada): o nome da empresa é escrito ao lado. Sem logo, o PDF mostra um selo com as letras abaixo.
                Nome, CNPJ, telefone, e-mail, site e endereço vêm do cadastro da empresa; as duas cores abaixo (principal e destaque) mudam todo o PDF, e o fundo claro das caixas é calculado a partir da cor principal.
              </p>
            )}
            {!novos && <p className="text-xs text-muted-foreground">O layout Atual mantém as cores da logo. Para escolher cores, use Executivo, Cartões, Ficha técnica, Proposta formal ou Premium.</p>}
          </div>

          {novos && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <SeletorCor rotulo="Cor principal" dica="Topo, total e títulos" valor={cfg.corPrincipal} onMudar={(c) => mudar({ corPrincipal: c })} />
                <SeletorCor rotulo="Cor de destaque" dica="Detalhes, selos e fim do degradê" valor={cfg.corDestaque} onMudar={(c) => mudar({ corDestaque: c })} />
              </div>
              {cfg.layout === 'PREMIUM' && (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label>Predefinições de cores (1 toque)</Label>
                    <div className="flex flex-wrap gap-2">
                      {PREDEFINICOES.map((pd) => (
                        <Button key={pd.nome} type="button" variant="outline" size="sm" className="max-sm:h-10" onClick={() => mudar(pd.cores)}>
                          <span className="size-4 rounded-full border" style={{ background: `linear-gradient(135deg, ${pd.cores.corPrincipal} 50%, ${pd.cores.corDestaque} 50%)` }} aria-hidden />{pd.nome}
                        </Button>
                      ))}
                    </div>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <SeletorCor rotulo="Cor escura" dica="Cabeçalho da tabela, título ORÇAMENTO e termo de aceite" valor={cfg.corEscura || cfg.corPrincipal} onMudar={(c) => mudar({ corEscura: c })} />
                    <SeletorCor rotulo="Cor de fundo" dica="Faixa do topo, caixas e fundo da folha" valor={cfg.corFundo || '#EEF1F5'} onMudar={(c) => mudar({ corFundo: c })} />
                  </div>
                  {(cfg.corEscura || cfg.corFundo) && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => mudar({ corEscura: null, corFundo: null })}><RotateCcw className="size-4" />Escura e fundo automáticos (calculados da cor principal)</Button>
                  )}
                </div>
              )}
              {padrao && (padrao.corPrincipal !== cfg.corPrincipal || padrao.corDestaque !== cfg.corDestaque) && (
                <Button type="button" variant="ghost" size="sm" onClick={() => mudar({ ...padrao, corEscura: null, corFundo: null })}><RotateCcw className="size-4" />Voltar às cores do modelo</Button>
              )}

              <div className="space-y-2">
                <Label>Quer efeito degradê ou cor lisa?</Label>
                <div className="grid grid-cols-2 gap-3">
                  {(['DEGRADE', 'LISO'] as const).map((ef) => (
                    <button
                      key={ef} type="button" onClick={() => mudar({ efeito: ef })} aria-pressed={cfg.efeito === ef}
                      className={cn('rounded-xl border p-2 text-left transition-all', cfg.efeito === ef ? 'border-primary ring-2 ring-primary' : 'hover:border-primary/40')}
                    >
                      <span
                        className="block h-10 rounded-lg"
                        style={{ background: ef === 'DEGRADE' ? `linear-gradient(90deg, ${cfg.corPrincipal}, ${cfg.corDestaque})` : cfg.corPrincipal }}
                      />
                      <span className="mt-1.5 flex items-center gap-1.5 text-sm font-semibold">
                        {cfg.efeito === ef && <Check className="size-4 text-primary" />}{ef === 'DEGRADE' ? 'Degradê' : 'Cor lisa'}
                      </span>
                    </button>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">O degradê aparece só nos blocos coloridos (topo, total e marcadores), como no modelo Cartões.</p>
              </div>

              <div className="max-w-[12rem] space-y-1">
                <Label>Selo (letras no topo)</Label>
                <Input value={cfg.sigla} maxLength={6} onChange={(e) => mudar({ sigla: e.target.value.toUpperCase().replace(/[^A-Z0-9&]/g, '') })} placeholder="Ex.: DHC" />
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <div className="fixed inset-x-0 bottom-[var(--barra-inferior)] z-20 border-t lg:left-[var(--menu-lateral)] bg-background/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-end gap-3">
          {mudou && <span className="text-sm text-muted-foreground">Alterações ainda não salvas</span>}
          <Button type="button" onClick={salvar} disabled={salvando || !mudou}><Save className="size-4" />{salvando ? 'Salvando…' : 'Salvar configuração'}</Button>
        </div>
      </div>
    </div>
  );
}

function SeletorCor({ rotulo, dica, valor, onMudar }: { rotulo: string; dica: string; valor: string; onMudar: (c: string) => void }) {
  const [texto, setTexto] = useState(valor);
  useEffect(() => { setTexto(valor); }, [valor]);
  return (
    <div className="space-y-2">
      <div>
        <Label>{rotulo}</Label>
        <p className="text-xs text-muted-foreground">{dica}</p>
      </div>
      <div className="flex items-center gap-2">
        <label className="relative size-11 shrink-0 cursor-pointer overflow-hidden rounded-lg border shadow-sm" style={{ background: valor }} title="Escolher cor">
          <input type="color" value={valor.toLowerCase()} onChange={(e) => onMudar(e.target.value.toUpperCase())} className="absolute inset-0 size-full cursor-pointer opacity-0" aria-label={rotulo} />
        </label>
        <Input
          value={texto} maxLength={7} className="w-28 font-mono uppercase"
          onChange={(e) => {
            const v = e.target.value.toUpperCase();
            setTexto(v);
            const h = v.startsWith('#') ? v : `#${v}`;
            if (/^#[0-9A-F]{6}$/.test(h)) onMudar(h);
          }}
          onBlur={() => setTexto(valor)}
        />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {SUGESTOES.map((c) => (
          <button
            key={c} type="button" onClick={() => onMudar(c)} title={c} aria-label={`Cor ${c}`}
            className={cn('size-7 rounded-full border-2 transition-transform hover:scale-110', valor === c ? 'border-foreground' : 'border-transparent')}
            style={{ background: c }}
          />
        ))}
      </div>
    </div>
  );
}

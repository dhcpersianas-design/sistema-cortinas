'use client';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/cliente';
import { NOMES_PERFIL, type Perfil } from '@/lib/perfis';

type Registro = {
  id: string; em: string; usuarioId: string | null; usuario: string; perfil: Perfil | null; empresa: string | null;
  tipo: string; acao: string; alvo: string | null; detalhes: Record<string, unknown> | null;
};
export type RespostaLogs = {
  registros: Registro[]; total: number; pagina: number; porPagina: number; dias: number;
  tipos: { id: string; nome: string }[]; usuarios: { id: string; nome: string }[]; podeExportar: boolean;
};
type Filtro = { usuarioId: string; tipo: string; de: string; ate: string; busca: string };
const VAZIO: Filtro = { usuarioId: '', tipo: '', de: '', ate: '', busca: '' };

const rotulos: Record<string, string> = {
  antes: 'Antes', depois: 'Depois', precoVendaUnitario: 'Preço de venda', custoUnitario: 'Custo', motivo: 'Motivo',
  perfil: 'Perfil', nome: 'Nome', status: 'Status', markupPct: 'Markup (%)', disponibilidade: 'Disponibilidade',
};
function resumo(d: unknown): string {
  if (d === null || d === undefined) return '';
  if (typeof d !== 'object') return String(d);
  return Object.entries(d as Record<string, unknown>).map(([k, v]) => `${rotulos[k] ?? k}: ${typeof v === 'object' && v ? `(${resumo(v)})` : String(v)}`).join('; ');
}

function consulta(f: Filtro, pagina?: number) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
  if (pagina) p.set('pagina', String(pagina));
  const s = p.toString();
  return s ? `?${s}` : '';
}

const selecao = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';

export function Logs({ inicial }: { inicial: RespostaLogs }) {
  const [r, setR] = useState(inicial);
  const [f, setF] = useState<Filtro>(VAZIO);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function buscar(filtro: Filtro, pagina = 1) {
    setErro(null); setCarregando(true);
    try { setR(await api<RespostaLogs>(`/api/logs${consulta(filtro, pagina)}`)); }
    catch (e) { setErro((e as Error).message); }
    finally { setCarregando(false); }
  }
  const mudar = (campo: keyof Filtro, v: string) => setF({ ...f, [campo]: v });
  const paginas = Math.max(1, Math.ceil(r.total / r.porPagina));

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Logs e auditoria</h1>
        <p className="text-sm text-muted-foreground">
          Quem fez o quê e quando. Os registros ficam guardados por {r.dias} dias e ninguém consegue alterar ou apagar.
          {!r.podeExportar && ' Você só consulta.'}
        </p>
      </div>

      <Card>
        <CardContent className="grid grid-cols-2 gap-3 py-4 lg:grid-cols-3">
          <label className="col-span-2 flex flex-col gap-1 text-sm lg:col-span-1">Usuário
            <select className={selecao} value={f.usuarioId} onChange={(e) => mudar('usuarioId', e.target.value)}>
              <option value="">Todos</option>
              {r.usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
            </select>
          </label>
          <label className="col-span-2 flex flex-col gap-1 text-sm lg:col-span-1">Tipo de ação
            <select className={selecao} value={f.tipo} onChange={(e) => mudar('tipo', e.target.value)}>
              <option value="">Todas</option>
              {r.tipos.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
            </select>
          </label>
          <label className="col-span-2 flex flex-col gap-1 text-sm lg:col-span-1">Buscar
            <Input value={f.busca} placeholder="Cliente, orçamento, ação..." onChange={(e) => mudar('busca', e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void buscar(f); }} />
          </label>
          <label className="flex flex-col gap-1 text-sm">De
            <Input type="date" value={f.de} onChange={(e) => mudar('de', e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-sm">Até
            <Input type="date" value={f.ate} onChange={(e) => mudar('ate', e.target.value)} />
          </label>
          <div className="col-span-2 flex flex-wrap items-end gap-2 lg:col-span-1">
            <Button disabled={carregando} onClick={() => buscar(f)}>Filtrar</Button>
            <Button variant="outline" disabled={carregando} onClick={() => { setF(VAZIO); void buscar(VAZIO); }}>Limpar</Button>
            {r.podeExportar && (
              <Button asChild variant="outline"><a href={`/api/logs/exportar.csv${consulta({ ...f })}`} download>Exportar (planilha)</a></Button>
            )}
          </div>
        </CardContent>
      </Card>

      {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
      <p className="text-sm text-muted-foreground">{r.total} registro(s)</p>

      <div className="flex flex-col gap-2">
        {r.registros.length === 0 && <p className="text-sm text-muted-foreground">Nenhum registro para este filtro.</p>}
        {r.registros.map((x) => (
          <Card key={x.id}>
            <CardContent className="flex flex-col gap-1 py-3 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-medium">{x.acao}{x.alvo ? ` · ${x.alvo}` : ''}</span>
                <span className="text-xs text-muted-foreground">{new Date(x.em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</span>
              </div>
              <div className="text-muted-foreground">
                {x.usuario}{x.perfil ? ` (${NOMES_PERFIL[x.perfil] ?? x.perfil})` : ''}{x.empresa ? ` · ${x.empresa}` : ''}
              </div>
              {x.detalhes && <div className="break-words text-xs text-muted-foreground">{resumo(x.detalhes)}</div>}
            </CardContent>
          </Card>
        ))}
      </div>

      {paginas > 1 && (
        <div className="flex items-center justify-between gap-2">
          <Button variant="outline" disabled={carregando || r.pagina <= 1} onClick={() => buscar(f, r.pagina - 1)}>Anterior</Button>
          <span className="text-sm">Página {r.pagina} de {paginas}</span>
          <Button variant="outline" disabled={carregando || r.pagina >= paginas} onClick={() => buscar(f, r.pagina + 1)}>Próxima</Button>
        </div>
      )}
    </div>
  );
}

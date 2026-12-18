'use client';
import { MULTIEMPRESA_ATIVA } from '@/lib/multiempresa';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CabecalhoPagina, Painel } from '@/components/pagina';
import { Avatar } from '../chat/avatar';
import { api } from '@/lib/cliente';
import { AuditoriaEquipe } from '@/components/auditoria-equipe';
import { NOMES_PERFIL, PERFIS_ATIVOS, type Perfil } from '@/lib/perfis';

export type Membro = {
  id: string; nome: string; login: string | null; cargo: string | null; perfil: Perfil; podeVerCustos: boolean | null; lerAvisosFinanceiros?: boolean;
  descontoMaxPct: string | null; comissaoPadrao?: string | null; ativo: boolean | null; ultimoLoginEm: string | null; lojaId: string; empresa: string; online: boolean; auditoriaRestanteSeg?: number;
};
type Acesso = { id: number; nome: string; login: string | null; em: string; empresa: string | null };

const fmt = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });

/** Verde piscando = online, vermelho fixo = offline. */
function Bolinha({ online }: { online: boolean }) {
  return (
    <span role="img" aria-label={online ? 'online' : 'offline'} title={online ? 'Online' : 'Offline'}
      className={`inline-block size-3 shrink-0 rounded-full ${online ? 'animate-pulse bg-green-500' : 'bg-red-500'}`} />
  );
}

export function Equipe({ inicial, meuId, empresas, empresaAtualId, souAdmin = false, manual = null }: { manual?: { versao: string; sistema: string } | null; inicial: Membro[]; souAdmin?: boolean; meuId: string; empresas: { id: string; nome: string }[]; empresaAtualId: string }) {
  const [membros, setMembros] = useState(inicial);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [acessos, setAcessos] = useState<Acesso[] | null>(null);
  // 0.0.93: painel Permissões (um por vez).
  const [permAberto, setPermAberto] = useState<string | null>(null);
  const [rascunho, setRascunho] = useState<{ podeVerCustos: boolean; lerAvisosFinanceiros: boolean; descontoMaxPct: string; comissaoPadrao: string }>({ podeVerCustos: false, lerAvisosFinanceiros: false, descontoMaxPct: '10', comissaoPadrao: '0' });

  // Atualiza quem está online a cada 30 segundos.
  useEffect(() => {
    const t = setInterval(() => {
      api<{ usuarios: Membro[] }>('/api/usuarios').then((d) => setMembros(d.usuarios)).catch(() => {});
    }, 30_000);
    return () => clearInterval(t);
  }, []);

  async function criar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    setErro(null); setOk(null);
    try {
      const { usuario } = await api<{ usuario: Membro }>('/api/usuarios', {
        method: 'POST',
        corpo: {
          nome: f.get('nome'), email: f.get('email'), cargo: String(f.get('cargo') || '') || undefined,
          perfil: f.get('perfil'), lojaId: f.get('lojaId') || undefined, podeVerCustos: f.get('podeVerCustos') === 'on',
          descontoMaxPct: String(f.get('descontoMaxPct') || '10'),
        },
      });
      setMembros((m) => [...m, usuario].sort((a, b) => a.empresa.localeCompare(b.empresa) || a.nome.localeCompare(b.nome)));
      setOk(`${usuario.nome} cadastrado. Login: ${usuario.login} · senha inicial: @123 (o sistema pede a troca no primeiro acesso).`);
      form.reset();
    } catch (err) {
      setErro((err as Error).message);
    }
  }

  async function alterar(id: string, corpo: Partial<Membro>) {
    setErro(null); setOk(null);
    try {
      const { usuario } = await api<{ usuario: Membro }>(`/api/usuarios/${id}`, { method: 'PATCH', corpo });
      setMembros((m) => m.map((x) => (x.id === id ? usuario : x)));
    } catch (err) {
      setErro((err as Error).message);
    }
  }

  function abrirPermissoes(m: Membro) {
    if (permAberto === m.id) { setPermAberto(null); return; }
    setRascunho({ podeVerCustos: Boolean(m.podeVerCustos), lerAvisosFinanceiros: Boolean(m.lerAvisosFinanceiros), descontoMaxPct: String(m.descontoMaxPct ?? '10'), comissaoPadrao: String(m.comissaoPadrao ?? '0') });
    setPermAberto(m.id);
  }

  async function salvarPermissoes(m: Membro) {
    setErro(null); setOk(null);
    try {
      const { usuario } = await api<{ usuario: Membro }>(`/api/usuarios/${m.id}`, { method: 'PATCH', corpo: rascunho });
      setMembros((l) => l.map((x) => (x.id === m.id ? usuario : x)));
      setPermAberto(null);
      setOk(`Permissões de ${m.nome} salvas (registrado no log).`);
    } catch (err) {
      setErro((err as Error).message);
    }
  }

  async function copiarId(m: Membro) {
    setErro(null); setOk(null);
    try {
      if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(m.id);
      else {
        const t = document.createElement('textarea');
        t.value = m.id; t.style.position = 'fixed'; t.style.opacity = '0';
        document.body.appendChild(t); t.select(); document.execCommand('copy'); document.body.removeChild(t);
      }
      setOk(`ID de ${m.nome} copiado: ${m.id}`);
    } catch {
      setErro(`Não deu para copiar sozinho. ID de ${m.nome}: ${m.id}`);
    }
  }

  async function redefinir(m: Membro) {
    if (!confirm(`Voltar a senha de ${m.nome} para @123? Ele será desconectado e terá que trocar a senha ao entrar.`)) return;
    setErro(null); setOk(null);
    try {
      await api(`/api/usuarios/${m.id}/redefinir-senha`, { method: 'POST', corpo: {} });
      setOk(`Senha de ${m.nome} redefinida para @123. Ele troca no próximo acesso.`);
      setMembros((l) => l.map((x) => (x.id === m.id ? { ...x, online: false } : x)));
    } catch (err) {
      setErro((err as Error).message);
    }
  }

  async function excluir(m: Membro) {
    if (!confirm(`Excluir ${m.nome} da equipe? Ele deixa de entrar no sistema, mas os orçamentos dele continuam. Você pode cadastrá-lo de novo depois.`)) return;
    setErro(null); setOk(null);
    try {
      await api(`/api/usuarios/${m.id}`, { method: 'DELETE' });
      setMembros((l) => l.filter((x) => x.id !== m.id));
      setOk(`${m.nome} excluído. O login e o e-mail ficaram livres para um novo cadastro.`);
    } catch (err) {
      setErro((err as Error).message);
    }
  }

  async function verAcessos() {
    setErro(null);
    try {
      setAcessos((await api<{ acessos: Acesso[] }>('/api/usuarios/acessos')).acessos);
    } catch (err) {
      setErro((err as Error).message);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Fase 4 do visual novo (Ver. 0.0.71): cabeçalho novo, avatar com online/offline e blocos arredondados. */}
      <CabecalhoPagina titulo="Equipe" descricao={`${membros.filter((m) => m.ativo).length} ${membros.filter((m) => m.ativo).length === 1 ? 'pessoa ativa' : 'pessoas ativas'} · ${membros.filter((m) => m.online).length} online agora`} />
      <div className="hidden">
        {/* Botão "Manual do robô" desativado (Gabriel, 09/12/2026: manuais saíram do sistema)
        {manual && <Button asChild variant="outline" size="sm" className="ml-auto"><a href="/api/manual-robo" target="_blank" rel="noopener noreferrer" title={`Manual do robô orçamentista ${manual.versao} (Sistema ${manual.sistema})`}>Manual do robô ({manual.versao})</a></Button>} */}
        {/* Botão 'Permissões do Gerente Geral' desativado (Gerente Geral aposentado, 09/12/2026). */}
      </div>
      {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
      {ok && <p className="text-sm text-primary">{ok}</p>}
      {souAdmin && (
        <div>
          <Button asChild variant="outline" size="sm"><a href="/equipe/cargos">Permissões do Atendente - Nível 1</a></Button>
        </div>
      )}

      <div className="flex flex-col gap-2">
        {membros.map((m) => (
          <Card key={m.id} className={`rounded-2xl ${m.ativo ? '' : 'opacity-60'}`}>
            <CardContent className="flex flex-wrap items-center gap-3 pt-5">
              <Avatar nome={m.nome} usuarioId={m.id} online={m.online} tamanho={44} />
              <div className="min-w-[10rem] flex-1">
                <div className="font-medium">{m.nome} {!m.ativo && <span className="text-sm text-muted-foreground">(inativo)</span>}</div>
                <div className="truncate text-sm text-muted-foreground">
                  Login: {m.login ?? '—'}{m.cargo ? ` · ${m.cargo}` : ''}{m.perfil === 'VENDEDOR' ? ` · ${m.empresa}` : ''}
                </div>
              </div>
              {m.id === meuId
                ? <Badge>{NOMES_PERFIL[m.perfil]}</Badge>
                : (
                  <select aria-label={`Perfil de ${m.nome}`} value={m.perfil} onChange={(e) => { const novo = e.target.value as Perfil; if (novo !== m.perfil && confirm(`Mudar o cargo de ${m.nome} para ${NOMES_PERFIL[novo]}? O acesso novo vale no próximo login (a sessão atual é encerrada) e a mudança fica no log.`)) void alterar(m.id, { perfil: novo }); else e.currentTarget.value = m.perfil; }}
                    className="h-10 min-w-0 rounded-md border border-input bg-card px-2 text-sm">
                    {!PERFIS_ATIVOS.includes(m.perfil) && <option value={m.perfil} disabled>{NOMES_PERFIL[m.perfil]} (cargo encerrado: escolha outro)</option>}
                    {PERFIS_ATIVOS.map((k) => <option key={k} value={k}>{NOMES_PERFIL[k]}</option>)}
                  </select>
                )}
              {MULTIEMPRESA_ATIVA && (m.perfil === 'ADMIN' || m.perfil === 'GERENTE') && empresas.length > 1 && <Badge className="text-muted-foreground">todas as empresas</Badge>}
              {/* Antigo bloco 'vê custos' (só aparecia para o cargo Vendas, que não existe mais): substituído pelo botão Permissões (0.0.93).
              {m.perfil === 'VENDEDOR' && (
                <>
                  <Badge className="text-muted-foreground">desconto até {m.descontoMaxPct}%</Badge>
                  <label className="flex min-h-10 items-center gap-2 text-sm">
                    <input type="checkbox" className="size-5" checked={Boolean(m.podeVerCustos)} onChange={(e) => alterar(m.id, { podeVerCustos: e.target.checked })} />
                    vê custos
                  </label>
                </>
              )} */}
              <Badge className="text-muted-foreground">desconto até {m.descontoMaxPct}%</Badge>
              {m.podeVerCustos && <Badge className="text-muted-foreground">vê custos</Badge>}
              {m.lerAvisosFinanceiros && <Badge className="text-muted-foreground">lê avisos financeiros</Badge>}
              {m.id !== meuId && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => abrirPermissoes(m)} aria-expanded={permAberto === m.id}>Permissões</Button>
                  <Button variant="outline" size="sm" onClick={() => copiarId(m)}>Copiar ID</Button>
                  <Button variant="outline" size="sm" onClick={() => redefinir(m)}>Redefinir senha</Button>
                  <Button variant="outline" size="sm" onClick={() => alterar(m.id, { ativo: !m.ativo })}>{m.ativo ? 'Desativar' : 'Reativar'}</Button>
                  <Button variant="outline" size="sm" className="text-destructive" onClick={() => excluir(m)}>Excluir</Button>
                </div>
              )}
              {m.perfil === 'MASTER_VENDAS' && m.ativo && m.id !== meuId && (
                <AuditoriaEquipe id={m.id} nome={m.nome} restanteInicial={m.auditoriaRestanteSeg ?? 0} />
              )}
              {permAberto === m.id && m.id !== meuId && (
                <div className="flex w-full flex-col gap-3 rounded-xl border bg-muted/30 p-4" role="group" aria-label={`Permissões de ${m.nome}`}>
                  <div className="font-medium">Permissões de {m.nome}</div>
                  <label className="flex min-h-10 items-center gap-2 text-sm">
                    <input type="checkbox" className="size-5" checked={rascunho.podeVerCustos} onChange={(e) => setRascunho({ ...rascunho, podeVerCustos: e.target.checked })} />
                    Pode ver custos de fábrica (somente leitura; cada consulta fica no log)
                  </label>
                  {m.perfil !== 'ADMIN' && m.perfil !== 'ATENDENTE' && (
                    <label className="flex min-h-10 items-center gap-2 text-sm">
                      <input type="checkbox" className="size-5" checked={rascunho.lerAvisosFinanceiros} onChange={(e) => setRascunho({ ...rascunho, lerAvisosFinanceiros: e.target.checked })} />
                      Lê os avisos financeiros no chat (somente leitura do canal #Financeiro; não escreve e não vê os outros canais)
                    </label>
                  )}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1"><Label htmlFor={`desc-${m.id}`}>Desconto máximo (%)</Label>
                      <Input id={`desc-${m.id}`} inputMode="decimal" value={rascunho.descontoMaxPct} onChange={(e) => setRascunho({ ...rascunho, descontoMaxPct: e.target.value })} /></div>
                    <div className="flex flex-col gap-1"><Label htmlFor={`com-${m.id}`}>Comissão padrão (%)</Label>
                      <Input id={`com-${m.id}`} inputMode="decimal" value={rascunho.comissaoPadrao} onChange={(e) => setRascunho({ ...rascunho, comissaoPadrao: e.target.value })} /></div>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => salvarPermissoes(m)}>Salvar permissões</Button>
                    <Button size="sm" variant="outline" onClick={() => setPermAberto(null)}>Cancelar</Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      <Painel titulo="Novo usuário">
        <div>
          <form onSubmit={criar} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2"><Label htmlFor="nome">Nome</Label><Input id="nome" name="nome" required /></div>
            <div className="flex flex-col gap-2"><Label htmlFor="cargo">Cargo (opcional, só texto; quem manda no acesso é o Perfil)</Label><Input id="cargo" name="cargo" maxLength={80} placeholder="Ex.: estagiária" /></div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="email">E-mail (só para o cadastro, não aparece para ninguém)</Label>
              <Input id="email" name="email" type="email" required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="perfil">Perfil</Label>
              <select id="perfil" name="perfil" defaultValue="MASTER_VENDAS" className="h-11 w-full min-w-0 rounded-md border border-input bg-card px-3 sm:h-10 sm:text-sm">
                {PERFIS_ATIVOS.map((k) => <option key={k} value={k}>{NOMES_PERFIL[k]}</option>)}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="descontoMaxPct">Desconto máximo (%)</Label>
              <Input id="descontoMaxPct" name="descontoMaxPct" inputMode="decimal" defaultValue="10" />
            </div>
            {MULTIEMPRESA_ATIVA && empresas.length > 1 && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="lojaId">Empresa (fixa depois de cadastrar)</Label>
                <select id="lojaId" name="lojaId" defaultValue={empresaAtualId} className="h-11 w-full min-w-0 rounded-md border border-input bg-card px-3 sm:h-10 sm:text-sm">
                  {empresas.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
                </select>
              </div>
            )}
            <label className="flex items-center gap-2 self-end pb-2 text-sm">
              <input type="checkbox" name="podeVerCustos" /> Pode ver custos de fábrica
            </label>
            <p className="text-sm text-muted-foreground sm:col-span-2">
              O login é criado sozinho a partir do nome (ex.: Maria Silva vira <b>mariasilva@</b>) e a senha inicial é <b>@123</b>. A troca é obrigatória no primeiro acesso.
            </p>
            <div className="sm:col-span-2"><Button type="submit">Cadastrar usuário</Button></div>
          </form>
        </div>
      </Painel>

      <Painel titulo="Acessos dos últimos 14 dias">
        <div className="flex flex-col gap-3">
          <div><Button variant="outline" size="sm" onClick={verAcessos}>{acessos ? 'Atualizar' : 'Ver acessos'}</Button></div>
          {acessos && (acessos.length === 0
            ? <p className="text-sm text-muted-foreground">Nenhum acesso no período.</p>
            : (
              <ul className="flex max-h-96 flex-col divide-y overflow-y-auto text-sm">
                {acessos.map((a) => (
                  <li key={a.id} className="flex flex-wrap justify-between gap-2 py-2">
                    <span><b>{a.nome}</b> <span className="text-muted-foreground">{a.login}{a.empresa ? ` · ${a.empresa}` : ''}</span></span>
                    <span className="tabular-nums">{fmt.format(new Date(a.em))}</span>
                  </li>
                ))}
              </ul>
            ))}
          <p className="text-xs text-muted-foreground">Registros com mais de 14 dias são apagados automaticamente.</p>
        </div>
      </Painel>
    </div>
  );
}

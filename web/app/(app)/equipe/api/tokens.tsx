'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Copy, KeyRound, ShieldOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { avisar } from '@/components/aviso-flutuante';
import { api } from '@/lib/cliente';

/** TOKEN DA API (Gabriel, 17/12/2026): a agente (ex.: Gabrielly) opera o sistema por /api/v1 com este token. Só o Presidente. */
type Token = { id: string; usuarioId: string; usuarioNome: string; nome: string; prefixo: string; criadoEm: string; ultimoUsoEm: string | null; revogadoEm: string | null };
type Usuario = { id: string; nome: string; perfil: string };
const hora = (v: string | null) => (v ? new Date(v).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '—');

export function TokensApi() {
  const [tokens, setTokens] = useState<Token[] | null>(null);
  const [usuarios, setUsuarios] = useState<Usuario[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [usuarioId, setUsuarioId] = useState('');
  const [nome, setNome] = useState('');
  const [novo, setNovo] = useState<{ token: string; usuario: string } | null>(null);
  const [revogar, setRevogar] = useState<string | null>(null);
  const [gerando, setGerando] = useState(false);

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      const r = await api<{ tokens: Token[]; usuarios: Usuario[] }>('/api/api-tokens');
      setTokens(r.tokens); setUsuarios(r.usuarios);
    } catch (e) { setErro((e as Error).message); }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  async function gerar() {
    setGerando(true); setErro(null);
    try {
      const r = await api<{ token: string }>('/api/api-tokens', { method: 'POST', corpo: { usuarioId, nome } });
      setNovo({ token: r.token, usuario: usuarios.find((u) => u.id === usuarioId)?.nome ?? '' });
      setNome(''); setUsuarioId('');
      await carregar();
    } catch (e) { setErro((e as Error).message); } finally { setGerando(false); }
  }
  async function revogarToken(id: string) {
    setErro(null);
    try { await api(`/api/api-tokens/${id}/revogar`, { method: 'POST' }); avisar('Token revogado.'); setRevogar(null); await carregar(); } catch (e) { setErro((e as Error).message); }
  }
  async function copiar() {
    if (!novo) return;
    try { await navigator.clipboard.writeText(novo.token); avisar('Token copiado.'); } catch { setErro('Não consegui copiar. Selecione o texto e copie à mão.'); }
  }

  const ativos = new Set((tokens ?? []).filter((t) => !t.revogadoEm).map((t) => t.usuarioId));
  const livres = usuarios.filter((u) => !ativos.has(u.id));

  return (
    <div className="entrar space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Token da API</h1>
          <p className="text-sm text-muted-foreground">Acesso direto da agente ao sistema (agenda, serviços terceirizados e clientes). Vale só para a empresa e o usuário escolhidos e tem as mesmas permissões dele.</p>
        </div>
        <Link href="/equipe"><Button variant="outline"><ArrowLeft className="size-4" /> Equipe</Button></Link>
      </div>

      {erro && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">{erro}</p>}

      {novo && (
        <Card className="border-amber-500/60">
          <CardContent className="space-y-2 p-4">
            <p className="font-semibold">Token de {novo.usuario}: copie agora</p>
            <p className="text-sm text-muted-foreground">Ele não será mostrado de novo. Guarde num lugar seguro e nunca o envie por chat ou e-mail.</p>
            <code className="block break-all rounded bg-muted p-2 text-sm" data-testid="token-novo">{novo.token}</code>
            <div className="flex gap-2">
              <Button onClick={() => void copiar()}><Copy className="size-4" /> Copiar</Button>
              <Button variant="outline" onClick={() => setNovo(null)}>Já guardei</Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="space-y-3 p-4">
          <h2 className="font-semibold">Gerar token</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="api-usuario">Usuário</Label>
              <select id="api-usuario" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={usuarioId} onChange={(e) => setUsuarioId(e.target.value)}>
                <option value="">Escolha…</option>
                {livres.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="api-nome">Nome do token</Label>
              <Input id="api-nome" value={nome} maxLength={80} placeholder="Ex.: Gabrielly - agente" onChange={(e) => setNome(e.target.value)} />
            </div>
          </div>
          <Button disabled={gerando || !usuarioId || nome.trim().length < 2} onClick={() => void gerar()}><KeyRound className="size-4" /> Gerar token</Button>
          <p className="text-xs text-muted-foreground">Um token ativo por usuário. Presidente e Gerente Geral não recebem token.</p>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-2 p-4">
          <h2 className="font-semibold">Tokens</h2>
          {tokens === null ? <p className="text-sm text-muted-foreground">Carregando…</p> : tokens.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum token ainda.</p> : (
            <ul className="divide-y">
              {tokens.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div className="text-sm">
                    <p className="font-medium">{t.nome} <span className="font-normal text-muted-foreground">· {t.usuarioNome}</span></p>
                    <p className="text-xs text-muted-foreground">{t.prefixo}… · criado {hora(t.criadoEm)} · último uso {hora(t.ultimoUsoEm)}{t.revogadoEm ? ` · REVOGADO ${hora(t.revogadoEm)}` : ''}</p>
                  </div>
                  {!t.revogadoEm && (revogar === t.id
                    ? <div className="flex gap-2"><Button variant="destructive" onClick={() => void revogarToken(t.id)}>Confirmar revogação</Button><Button variant="outline" onClick={() => setRevogar(null)}>Voltar</Button></div>
                    : <Button variant="outline" onClick={() => setRevogar(t.id)}><ShieldOff className="size-4" /> Revogar</Button>)}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

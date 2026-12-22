'use client';
import { useCallback, useEffect, useState } from 'react';
import { useBuscaComLista } from '@/lib/teclado';
import { useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CabecalhoPagina, CampoBusca, LinhaLista, Vazio } from '@/components/pagina';
import { Avatar } from '../chat/avatar';
import { Mensagens } from '@/components/cadastro/campos';
import {
  baixarPacote, buscar, contarPendentes, enviarFila, lerRecusados, limparRecusados, type Cliente,
} from '@/lib/clientes-offline';
import { FichaCliente } from './ficha-cliente';
import { FormCliente } from './form-cliente';

/** Troca a tela sem ir ao servidor (funciona offline): ?c=<id>, ?c=novo, ?c=<id>&editar=1. */
function irPara(params: Record<string, string> | null) {
  const url = params ? `/clientes?${new URLSearchParams(params)}` : '/clientes';
  window.history.pushState(null, '', url);
}

export function Clientes({ admin, presidente = false }: { admin: boolean; presidente?: boolean }) {
  const sp = useSearchParams();
  const aberto = sp.get('c');
  const editando = sp.get('editar') === '1';

  const [q, setQ] = useState('');
  const { listaRef, propsBusca } = useBuscaComLista(q);
  const [lista, setLista] = useState<Cliente[] | null>(null);
  const [offline, setOffline] = useState(false);
  const [pendentes, setPendentes] = useState(0);
  const [recusados, setRecusados] = useState<string[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [versao, setVersao] = useState(0); // força nova busca após gravar/sincronizar

  const sincronizar = useCallback(async (forcar = false) => {
    try {
      const r = await enviarFila();
      if (r.enviados || r.recusados.length) setVersao((v) => v + 1);
      await baixarPacote(forcar === true);
    } catch { /* sem internet: fica com o que está no aparelho */ }
    setPendentes(await contarPendentes());
    setRecusados(await lerRecusados());
  }, []);

  useEffect(() => {
    sincronizar();
    const aoVoltarOnline = () => { void sincronizar(true); };
    window.addEventListener('online', aoVoltarOnline);
    return () => window.removeEventListener('online', aoVoltarOnline);
  }, [sincronizar]);

  useEffect(() => {
    let vivo = true;
    const t = setTimeout(async () => {
      try {
        const r = await buscar(q);
        if (!vivo) return;
        setLista(r.clientes); setOffline(r.offline); setErro(null);
      } catch (e) { if (vivo) setErro((e as Error).message); }
    }, q ? 250 : 0);
    return () => { vivo = false; clearTimeout(t); };
  }, [q, versao]);

  async function aposGravar(c: Cliente) {
    setPendentes(await contarPendentes());
    setVersao((v) => v + 1);
    irPara({ c: c.id });
  }

  const barraStatus = (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {offline && <Badge className="border-amber-500/50 text-amber-700 dark:text-amber-400">Sem internet: dados do aparelho</Badge>}
      {pendentes > 0 && <Badge className="border-amber-500/50">{pendentes} alteração(ões) aguardando envio</Badge>}
      {!offline && pendentes === 0 && lista && <span className="text-muted-foreground">Sincronizado</span>}
    </div>
  );

  if (aberto === 'novo' || (aberto && editando)) {
    return (
      <div className="flex flex-col gap-4">
        {barraStatus}
        <FormCliente clienteId={aberto === 'novo' ? null : aberto} admin={admin}
          onSalvo={aposGravar} onCancelar={() => irPara(aberto === 'novo' ? null : { c: aberto })} />
      </div>
    );
  }
  if (aberto) {
    return (
      <div className="flex flex-col gap-4">
        {barraStatus}
        <FichaCliente id={aberto} admin={admin} presidente={presidente} onVoltar={() => irPara(null)} onEditar={() => irPara({ c: aberto, editar: '1' })}
          onAlterado={() => setVersao((v) => v + 1)} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Fase 4 do visual novo (Ver. 0.0.71): cabeçalho, busca com lupa e linhas com avatar. Mesmos dados e regras de antes. */}
      <CabecalhoPagina titulo="Clientes" descricao={lista ? `${lista.length} ${lista.length === 1 ? 'cliente' : 'clientes'}${q ? ' na busca' : ''}` : undefined}
        acoes={<Button onClick={() => irPara({ c: 'novo' })}>Novo cliente</Button>} status={barraStatus} />
      {recusados.length > 0 && (
        <div className="flex flex-col gap-2 rounded-md border border-destructive/40 p-3 text-sm">
          <strong>Alterações feitas sem internet que o sistema recusou:</strong>
          <ul className="list-disc pl-5">{recusados.map((r) => <li key={r}>{r}</li>)}</ul>
          <Button variant="outline" size="sm" className="self-start" onClick={async () => { await limparRecusados(); setRecusados([]); }}>Entendi</Button>
        </div>
      )}
      <CampoBusca value={q} onChange={(e) => setQ(e.target.value)} {...propsBusca}
        placeholder="Buscar por nome, telefone, CPF, cidade ou produto (ex.: linho, wave)" aria-label="Buscar clientes" />
      <Mensagens erro={erro} />
      {lista === null ? (
        <p className="text-sm text-muted-foreground">Carregando…</p>
      ) : lista.length === 0 ? (
        <Vazio>{q ? 'Nenhum cliente encontrado.' : 'Nenhum cliente cadastrado ainda.'}</Vazio>
      ) : (
        <div ref={listaRef} className="flex flex-col gap-2">
          {lista.map((c) => (
            <LinhaLista key={c.id} data-teclado-item onClick={() => irPara({ c: c.id })}
              inicio={<Avatar nome={c.nomeCompleto} tamanho={40} />}
              titulo={<>{c.nomeCompleto} {c.pendente && <Badge className="border-amber-500/50">não enviado</Badge>}{c.ativo === false && <Badge className="text-muted-foreground">inativo</Badge>}</>}
              linhas={[c.telefoneFormatado, [c.bairro, c.cidade].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}
              fim={admin && c.vendedorResponsavelNome ? <span className="hidden text-xs text-muted-foreground sm:inline">{c.vendedorResponsavelNome}</span> : undefined} />
          ))}
        </div>
      )}
    </div>
  );
}

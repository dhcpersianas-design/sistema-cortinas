'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { classeSelect, Mensagens } from '@/components/cadastro/campos';
import { api } from '@/lib/cliente';
import { dinheiro } from '@/lib/utils';

type Servico = { id: string; sku: string; nome: string; unidade: string; precoVendaUnitario: string; custoUnitario?: string; ativo: boolean };
type Padrao = { papel: string; sku: string; produto: Servico | null };
type Linha = {
  id: number; nome: string; paiId: number | null; caminho: string; nivel: number;
  manual: string | null; motorizada: string | null;
  manualEfetiva: string; manualOrigem: string; motorizadaEfetiva: string; motorizadaOrigem: string;
};
type Excecao = { id: string; sku: string; nome: string; categoria: string; ativo: boolean; manual: string | null; motorizada: string | null };
type Dados = { padroes: Padrao[]; categorias: Linha[]; servicos: Servico[]; excecoes: Excecao[] };

const ID_INSTALACAO = 9;

/** "SRV-002 · Instalação Persiana Manual · R$ 140,00" (ou o aviso de que falta cadastrar). */
export function textoServico(servicos: Servico[], sku: string | null | undefined): string {
  if (!sku) return '—';
  const s = servicos.find((x) => x.sku === sku);
  if (!s) return `${sku} · NÃO CADASTRADO (não entra no preço)`;
  return `${s.sku} · ${dinheiro(s.precoVendaUnitario)}${s.ativo ? '' : ' · INATIVO (não entra no preço)'} · ${s.nome}`;
}

/**
 * Regras de instalação (Gabriel, 28/11/2026).
 * Em cada linha de persiana o Gabriel escolhe o serviço da instalação manual e da motorizada.
 * Em branco = igual à linha de cima; nenhuma = padrão SRV-002 / SRV-003.
 * O produto pode ter exceção própria (no cadastro do produto). Cortina: modelo pronto.
 */
export function RegrasInstalacao() {
  const [dados, setDados] = useState<Dados | null>(null);
  const [msg, setMsg] = useState<{ erro?: string; ok?: string; avisos?: string[] }>({});

  const carregar = useCallback(() => {
    api<Dados>('/api/catalogo/regras-instalacao').then(setDados).catch((e) => setMsg({ erro: (e as Error).message }));
  }, []);
  useEffect(carregar, [carregar]);

  async function salvar(l: Linha, manual: string, motorizada: string) {
    setMsg({});
    try {
      const r = await api<{ avisos: string[] }>(`/api/catalogo/categorias/${l.id}/instalacao`, {
        method: 'PUT', corpo: { manual: manual || null, motorizada: motorizada || null },
      });
      setMsg({ ok: `${l.caminho}: regra de instalação salva. Vale para os próximos cálculos.`, avisos: r.avisos });
      carregar();
    } catch (e) { setMsg({ erro: (e as Error).message }); }
  }

  const servicos = dados?.servicos ?? [];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" size="sm"><Link href="/catalogo">← Catálogo</Link></Button>
        <h1 className="flex-1 text-xl font-semibold">Regras de instalação</h1>
      </div>
      <Mensagens erro={msg.erro} ok={msg.ok} avisos={msg.avisos} />

      <Card>
        <CardHeader>
          <CardTitle>1. Serviços de instalação padrão</CardTitle>
          <CardDescription>
            O orçamento soma a instalação sozinho. Estes são os serviços usados quando nenhuma regra diz outra coisa.
            O valor cobrado é o <strong>preço de venda</strong> do serviço no Catálogo (para mudar o valor, edite o serviço).
            Serviço que falta ou está inativo <strong>não entra no preço</strong> e o vendedor vê um aviso.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!dados ? <p className="text-sm text-muted-foreground">Carregando…</p> : (
            <div className="flex flex-col divide-y">
              {dados.padroes.map((p) => (
                <div key={p.sku} className="grid items-center gap-2 py-2 sm:grid-cols-[12rem_1fr_auto]">
                  <span className="font-medium">{p.papel}</span>
                  <span className="text-sm">
                    {p.produto
                      ? <>{p.sku} · {p.produto.nome} · <strong>{dinheiro(p.produto.precoVendaUnitario)}</strong>{p.produto.unidade === 'PC' ? ' por peça' : ''}
                        {!p.produto.ativo && <span className="ml-2 rounded bg-amber-500/15 px-1.5 py-0.5 text-xs text-amber-700 dark:text-amber-400">inativo: não entra no preço</span>}</>
                      : <><span className="font-mono">{p.sku}</span> <span className="ml-1 rounded bg-destructive/15 px-1.5 py-0.5 text-xs text-destructive">falta cadastrar: não entra no preço</span></>}
                  </span>
                  {p.produto
                    ? <Button asChild size="sm" variant="outline"><Link href={`/catalogo/${p.produto.id}`}>Mudar valor</Link></Button>
                    : <Button asChild size="sm"><Link href={`/catalogo/novo?sku=${encodeURIComponent(p.sku)}&nome=${encodeURIComponent(`Instalação ${p.papel}`)}&categoria=${ID_INSTALACAO}&unidade=${p.papel.startsWith('Persiana') ? 'PC' : 'UN'}`}>Cadastrar</Link></Button>}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>2. Persianas: instalação por linha</CardTitle>
          <CardDescription>
            Escolha o serviço que entra em cada linha, separado para manual e motorizada. Em branco = igual à linha de cima.
            Ex.: se a instalação do Painel custa diferente, cadastre um serviço novo em Serviços › Instalação
            (ex.: SRV-010 Instalação Painel) e escolha aqui. A quantidade é sempre 1 por peça.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!dados ? <p className="text-sm text-muted-foreground">Carregando…</p> : (
            <div className="flex flex-col divide-y">
              {dados.categorias.map((l) => (
                <LinhaRegra key={`${l.id}-${l.manual}-${l.motorizada}`} l={l} pai={dados.categorias.find((x) => x.id === l.paiId)} servicos={servicos} salvar={salvar} />
              ))}
            </div>
          )}
          <div className="mt-3">
            <Button asChild size="sm" variant="outline">
              <Link href={`/catalogo/novo?categoria=${ID_INSTALACAO}&unidade=PC&nome=${encodeURIComponent('Instalação ')}`}>Cadastrar outro serviço de instalação</Link>
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>3. Exceções por produto</CardTitle>
          <CardDescription>
            Quando um produto específico tem instalação diferente da linha dele, abra o produto no Catálogo e escolha em
            “Instalação deste produto”. A exceção do produto vale mais que a regra da linha.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!dados ? null : dados.excecoes.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum produto com exceção. Todos seguem a regra da linha.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground"><tr><th className="py-1 pr-3">Produto</th><th className="pr-3">Manual</th><th>Motorizada</th></tr></thead>
                <tbody>
                  {dados.excecoes.map((e) => (
                    <tr key={e.id} className={`border-t ${e.ativo ? '' : 'opacity-60'}`}>
                      <td className="py-1 pr-3"><Link className="underline" href={`/catalogo/${e.id}`}>{e.sku}</Link> · {e.nome}<span className="block text-xs text-muted-foreground">{e.categoria}</span></td>
                      <td className="pr-3">{e.manual ? textoServico(servicos, e.manual) : <span className="text-muted-foreground">da linha</span>}</td>
                      <td>{e.motorizada ? textoServico(servicos, e.motorizada) : <span className="text-muted-foreground">da linha</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Cortinas</CardTitle>
          <CardDescription>
            Cortina usa a instalação “Cortina até 3 m” ou, com trilho acima de 3 m, a “Cortina acima de 3 m” (serviços do item 1).
            Para um modelo com instalação diferente, escolha o serviço no próprio modelo em{' '}
            <Link className="underline" href="/catalogo/modelos">Modelos de cortina</Link>.
          </CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}

function SelectServico({ id, rotulo, valor, mudar, servicos, herdado }: {
  id: string; rotulo: string; valor: string; mudar: (v: string) => void; servicos: Servico[]; herdado: string;
}) {
  const fora = valor && !servicos.some((s) => s.sku === valor);
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs text-muted-foreground">{rotulo}</label>
      <select id={id} value={valor} onChange={(e) => mudar(e.target.value)} className={classeSelect}>
        <option value="">{herdado}</option>
        {fora && <option value={valor}>{textoServico(servicos, valor)}</option>}
        {servicos.map((s) => <option key={s.sku} value={s.sku}>{textoServico(servicos, s.sku)}</option>)}
      </select>
    </div>
  );
}

function LinhaRegra({ l, pai, servicos, salvar }: { l: Linha; pai?: Linha; servicos: Servico[]; salvar: (l: Linha, manual: string, motorizada: string) => void }) {
  const [manual, setManual] = useState(l.manual ?? '');
  const [motor, setMotor] = useState(l.motorizada ?? '');
  const mudou = manual !== (l.manual ?? '') || motor !== (l.motorizada ?? '');
  const deCima = (sku: string | undefined, origem: string | undefined) =>
    `${!pai || origem === 'padrão' ? 'Padrão' : `Igual a ${origem}`}: ${textoServico(servicos, sku)}`;
  return (
    <div className="grid items-end gap-2 py-3 sm:grid-cols-[10rem_1fr_1fr_auto]" style={{ paddingLeft: `${Math.max(0, l.nivel - 1) * 1.25}rem` }}>
      <span className={l.paiId === null ? 'font-semibold' : 'font-medium'}>{l.paiId === null ? 'Todas as persianas' : l.nome}</span>
      <SelectServico id={`man-${l.id}`} rotulo="Manual" valor={manual} mudar={setManual} servicos={servicos}
        herdado={deCima(pai?.manualEfetiva ?? 'SRV-002', pai?.manualOrigem)} />
      <SelectServico id={`mot-${l.id}`} rotulo="Motorizada" valor={motor} mudar={setMotor} servicos={servicos}
        herdado={deCima(pai?.motorizadaEfetiva ?? 'SRV-003', pai?.motorizadaOrigem)} />
      <Button size="sm" variant={mudou ? 'default' : 'outline'} disabled={!mudou} onClick={() => salvar(l, manual, motor)}>Salvar</Button>
    </div>
  );
}

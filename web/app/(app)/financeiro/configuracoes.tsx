'use client';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { classeSelect, Mensagens } from '@/components/cadastro/campos';
import { api } from '@/lib/cliente';
import { moeda } from '../orcamentos/formato';
import { FORMAS_RECEB, nomeForma } from './comum';

export type Config = {
  taxas: { id: number; forma: string; parcelas: number; bandeira: string; mdr: string; antecipacao: string; diasRepasse: number }[];
  contas: { id: string; nome: string; tipo: string; saldoInicial: string; saldo: string; ativo: boolean; diaFechamento: number | null; diaVencimento: number | null; limite: string | null }[];
  planoContas: { id: number; codigo: string; nome: string; grupo: string }[];
  parametros: { chave: string; rotulo: string; dica: string; valor: string | null }[];
};

const TIPO_CONTA: Record<string, string> = { CONTA_CORRENTE: 'Conta no banco', CAIXA: 'Dinheiro (caixa)', MAQUININHA: 'Maquininha', CARTAO_CREDITO: 'Cartão de crédito' };
const semZeros = (v: string | null) => (v == null ? '' : String(Number(v)).replace('.', ','));

export function Configuracoes() {
  const [c, setC] = useState<Config | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const carregar = useCallback(() => api<Config>('/api/financeiro/config').then(setC).catch((e) => setErro((e as Error).message)), []);
  useEffect(() => { carregar(); }, [carregar]);
  const feito = (m: string) => { setOk(m); setErro(null); carregar(); };
  const falha = (e: unknown) => { setErro((e as Error).message); setOk(null); };
  if (!c) return erro ? <Mensagens erro={erro} /> : <p className="text-sm text-muted-foreground">Carregando…</p>;
  return (
    <div className="space-y-4">
      <Mensagens erro={erro} ok={ok} />
      <Taxas c={c} onFeito={feito} onErro={falha} />
      <Contas c={c} onFeito={feito} onErro={falha} />
      <MetaMensal onFeito={feito} onErro={falha} />
      <Parametros c={c} onFeito={feito} onErro={falha} />
    </div>
  );
}

type P = { c: Config; onFeito: (m: string) => void; onErro: (e: unknown) => void };

const GRUPOS_TAXA: [string, string][] = [['TODAS', 'PIX, dinheiro e boleto'], ['VISA_MASTER', 'Cartão (tabela Visa/Mastercard, vale para todas as bandeiras)'], ['LINK', 'Link de pagamento InfinitePay (todas as bandeiras)']];

function Taxas({ c, onFeito, onErro }: P) {
  const repasse = Number(c.parametros.find((p) => p.chave === 'REPASSAR_TAXA_CARTAO')?.valor ?? 0) > 0;
  return (
    <Card>
      <CardHeader><CardTitle>Taxas da maquininha e do boleto</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          {repasse
            ? 'Desconto só no PIX. Débito (à vista) e crédito até o limite "sem juros" (padrão 4x nos orçamentos novos; os antigos seguem em 3x; em Regras do negócio): o cliente paga o valor cheio e a taxa sai da margem da loja. Acima disso (até 12x) a taxa vai embutida no valor cheio e a margem não muda. '
            : 'A taxa entra no cálculo da margem do orçamento e no valor que realmente cai na conta. '}
          Maquininha e link: o valor da venda menos a taxa cai inteiro em 1 dia útil depois do pagamento (sem sábado e domingo), mesmo no parcelado. Feriados não são considerados.
        </p>
        <form className="space-y-1" onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          try {
            await api('/api/financeiro/taxas', { method: 'PUT', corpo: { taxas: c.taxas.map((t) => ({ id: t.id, mdr: f.get(`mdr${t.id}`), antecipacao: f.get(`ant${t.id}`), diasRepasse: Number(f.get(`dias${t.id}`)) })) } });
            onFeito('Taxas salvas.');
          } catch (x) { onErro(x); }
        }}>
          {GRUPOS_TAXA.map(([b, titulo]) => {
            const linhas = c.taxas.filter((t) => t.bandeira === b);
            if (linhas.length === 0) return null;
            return (
              <div key={b} className="space-y-1 pb-2">
                <div className="pt-2 font-medium">{titulo}</div>
                <div className="grid grid-cols-[1fr_4.5rem_4.5rem_4.5rem] gap-2 text-xs text-muted-foreground"><span>Forma</span><span>Taxa %</span><span>Antecip. %</span><span>Dias p/ cair</span></div>
                {linhas.map((t) => (
                  <div key={t.id} className="grid grid-cols-[1fr_4.5rem_4.5rem_4.5rem] items-center gap-2">
                    <span>{nomeForma(t.forma)}{t.forma === 'CREDITO_PARCELADO' ? ` ${t.parcelas}x` : ''}</span>
                    <Input name={`mdr${t.id}`} inputMode="decimal" defaultValue={semZeros(t.mdr)} />
                    <Input name={`ant${t.id}`} inputMode="decimal" defaultValue={semZeros(t.antecipacao)} />
                    <Input name={`dias${t.id}`} inputMode="numeric" defaultValue={t.diasRepasse} />
                  </div>
                ))}
              </div>
            );
          })}
          <Button className="mt-2">Salvar taxas</Button>
        </form>
      </CardContent>
    </Card>
  );
}

function Contas({ c, onFeito, onErro }: P) {
  const [editando, setEditando] = useState<string | null>(null);
  const [tipoForm, setTipoForm] = useState('CONTA_CORRENTE');
  const abrir = (id: string, tipo = 'CONTA_CORRENTE') => { setTipoForm(tipo); setEditando(id); };
  const form = (x?: Config['contas'][number]) => (
    <form className="grid gap-2 rounded-2xl border bg-muted/30 p-3 sm:grid-cols-4" onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const corpo = { nome: f.get('nome'), tipo: f.get('tipo'), saldoInicial: f.get('saldo') || '0', ativo: f.get('ativo') === 'on', diaFechamento: f.get('fech') || null, diaVencimento: f.get('venc') || null, limite: f.get('limite') || null };
      try {
        await api(x ? `/api/financeiro/contas/${x.id}` : '/api/financeiro/contas', { method: x ? 'PUT' : 'POST', corpo });
        setEditando(null); onFeito('Conta salva.');
      } catch (err) { onErro(err); }
    }}>
      <label className="flex flex-col gap-1">Nome<Input name="nome" required defaultValue={x?.nome} /></label>
      <label className="flex flex-col gap-1">Tipo
        <select name="tipo" className={classeSelect} value={tipoForm} onChange={(e) => setTipoForm(e.target.value)}>
          {Object.entries(TIPO_CONTA).map(([k, n]) => <option key={k} value={k}>{n}</option>)}
        </select>
      </label>
      {tipoForm === 'CARTAO_CREDITO' ? (
        <>
          <label className="flex flex-col gap-1">Dia do fechamento da fatura<Input name="fech" type="number" min={1} max={31} defaultValue={x?.diaFechamento ?? ''} /></label>
          <label className="flex flex-col gap-1">Dia do vencimento<Input name="venc" type="number" min={1} max={31} defaultValue={x?.diaVencimento ?? ''} /></label>
          <label className="flex flex-col gap-1">Limite (opcional)<Input name="limite" inputMode="decimal" defaultValue={x?.limite ? x.limite.replace('.', ',') : ''} /></label>
        </>
      ) : (
        <label className="flex flex-col gap-1">Saldo no dia em que começou a usar o sistema<Input name="saldo" inputMode="decimal" defaultValue={x ? x.saldoInicial.replace('.', ',') : '0'} /></label>
      )}
      <label className="flex items-center gap-2"><input type="checkbox" name="ativo" defaultChecked={x?.ativo ?? true} /> Em uso</label>
      <div className="flex gap-2 sm:col-span-4"><Button>Salvar</Button><Button type="button" variant="ghost" onClick={() => setEditando(null)}>Fechar</Button></div>
    </form>
  );
  return (
    <Card>
      <CardHeader><CardTitle>Contas e cartões</CardTitle></CardHeader>
      <CardContent className="space-y-2 text-sm">
        {c.contas.map((x) => (
          <div key={x.id}>
            <div className="flex flex-wrap items-center gap-2 border-b py-1">
              <span className="flex-1">{x.nome} <span className="text-xs text-muted-foreground">({TIPO_CONTA[x.tipo] ?? x.tipo}{x.ativo ? '' : ', fora de uso'})</span></span>
              {x.tipo === 'CARTAO_CREDITO'
                ? <span className="text-xs text-muted-foreground">{[x.diaFechamento && `fecha dia ${x.diaFechamento}`, x.diaVencimento && `vence dia ${x.diaVencimento}`, x.limite && `limite ${moeda(x.limite)}`].filter(Boolean).join(' · ')}</span>
                : <span>saldo {moeda(x.saldo)}</span>}
              <Button size="sm" variant="outline" onClick={() => abrir(x.id, x.tipo)}>Editar</Button>
            </div>
            {editando === x.id && form(x)}
          </div>
        ))}
        {editando === 'nova' ? form() : <Button variant="outline" onClick={() => abrir('nova')}>Nova conta ou cartão</Button>}
      </CardContent>
    </Card>
  );
}

/** Meta mensal líquida (só Presidente; o servidor também recusa os demais). Vale do mês atual em diante; meses passados não mudam. */
function MetaMensal({ onFeito, onErro }: Pick<P, 'onFeito' | 'onErro'>) {
  const [hist, setHist] = useState<{ mes: string; valor: string }[] | null>(null);
  const [sem, setSem] = useState(false);
  const carregar = useCallback(() => api<{ historico: { mes: string; valor: string }[] }>('/api/financeiro/meta/historico').then((r) => setHist(r.historico)).catch(() => setSem(true)), []);
  useEffect(() => { carregar(); }, [carregar]);
  if (sem) return null;
  const atual = hist?.[0];
  return (
    <Card>
      <CardHeader><CardTitle>Meta mensal líquida</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">Meta de ganho líquido do mês (não é faturamento bruto). A nova meta vale do mês atual em diante; os meses passados ficam como estavam.</p>
        <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          try { await api('/api/financeiro/meta', { method: 'PUT', corpo: { valor: String(f.get('valor') ?? '') } }); onFeito('Meta mensal salva. Vale do mês atual em diante.'); carregar(); } catch (x) { onErro(x); }
        }}>
          <label className="flex flex-col gap-1">Meta mensal líquida (R$)
            <Input name="valor" inputMode="decimal" placeholder="0,00" defaultValue={atual ? Number(atual.valor).toFixed(2).replace('.', ',') : ''} />
          </label>
          <Button>Salvar meta</Button>
        </form>
        {hist && hist.length > 0 && (
          <div className="text-xs text-muted-foreground">
            Histórico: {hist.map((h) => `${h.mes.slice(5)}/${h.mes.slice(0, 4)}: ${moeda(h.valor)}`).join(' · ')}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Parametros({ c, onFeito, onErro }: P) {
  return (
    <Card>
      <CardHeader><CardTitle>Regras do negócio</CardTitle></CardHeader>
      <CardContent>
        <form className="grid gap-3 text-sm sm:grid-cols-2" onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const valores = Object.fromEntries(c.parametros.map((p) => [p.chave, String(f.get(p.chave) ?? '')]).filter(([, v]) => v !== ''));
          try { await api('/api/financeiro/parametros', { method: 'PUT', corpo: { valores } }); onFeito('Regras salvas. Valem a partir de hoje.'); } catch (x) { onErro(x); }
        }}>
          {c.parametros.map((p) => (
            <label key={p.chave} className="flex flex-col gap-1">{p.rotulo}
              <Input name={p.chave} inputMode="decimal" defaultValue={semZeros(p.valor)} />
              <span className="text-xs text-muted-foreground">{p.dica}</span>
            </label>
          ))}
          <div className="sm:col-span-2"><Button>Salvar regras</Button></div>
        </form>
      </CardContent>
    </Card>
  );
}

export { FORMAS_RECEB };

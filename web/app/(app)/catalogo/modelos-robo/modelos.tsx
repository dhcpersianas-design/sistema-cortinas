'use client';
import { useEffect, useState } from 'react';
import { CabecalhoPagina, Vazio } from '@/components/pagina';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Mensagens } from '@/components/cadastro/campos';
import { api } from '@/lib/cliente';

type Tipo = 'CORTINA' | 'PERSIANA';
type ModeloRobo = {
  id: string; tipo: Tipo; nome: string; ativo: boolean; codigoRobo: string | null; liberadoRobo: boolean;
  larguraMinM: string | null; larguraMaxM: string | null; alturaMinM: string | null; alturaMaxM: string | null;
  areaMaxM2: string | null; folgaLarguraM: string | null; folgaAlturaM: string | null; motorizavel: boolean | null;
  completo: boolean;
};

const br = (v: string | null) => (v ? v.replace('.', ',') : '');
const paraApi = (v: string) => (v.trim() === '' ? null : v.trim().replace(',', '.'));

/**
 * "Modelos do robô" (20/12/2026): lista para o Presidente ligar/desligar a chave liberado_robo de cada
 * modelo pronto, em lista, sem precisar digitar limite nenhum (Gabriel, 20/12/2026) — só o código do robô
 * é obrigatório para ligar. Os limites de largura/altura/área são um teto OPCIONAL por cima do que o
 * sistema já aceita: em branco, o robô vende do jeito que o sistema já aceitaria pela tela, sem teto extra.
 * A rota já existia desde o PR A (/api/modelos-robo), mas nunca tinha tela.
 */
export function ModelosRobo() {
  const [modelos, setModelos] = useState<ModeloRobo[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);

  function recarregar() {
    api<{ modelos: ModeloRobo[] }>('/api/modelos-robo').then((r) => setModelos(r.modelos)).catch((e) => setErro((e as Error).message));
  }
  useEffect(recarregar, []);

  async function salvarCampo(m: ModeloRobo, campo: 'codigoRobo' | 'larguraMinM' | 'larguraMaxM' | 'alturaMinM' | 'alturaMaxM' | 'areaMaxM2' | 'folgaLarguraM' | 'folgaAlturaM', valorTela: string) {
    const valor = campo === 'codigoRobo' ? (valorTela.trim() || null) : paraApi(valorTela);
    if (valor === (m[campo] ?? null)) return;
    setOcupado(m.id); setErro(null);
    try {
      const r = await api<{ modelo: ModeloRobo }>(`/api/modelos-robo/${m.tipo}/${m.id}`, { method: 'PATCH', corpo: { [campo]: valor } });
      setModelos((atual) => (atual ?? []).map((x) => (x.id === m.id ? r.modelo : x)));
    } catch (e) { setErro((e as Error).message); recarregar(); }
    finally { setOcupado(null); }
  }

  async function alternarLiberado(m: ModeloRobo) {
    setOcupado(m.id); setErro(null);
    try {
      await api(`/api/modelos-robo/${m.tipo}/${m.id}/liberar`, { method: 'PATCH', corpo: { liberar: !m.liberadoRobo } });
      setModelos((atual) => (atual ?? []).map((x) => (x.id === m.id ? { ...x, liberadoRobo: !m.liberadoRobo } : x)));
    } catch (e) { setErro((e as Error).message); }
    finally { setOcupado(null); }
  }

  const campoNumero = (m: ModeloRobo, campo: 'larguraMinM' | 'larguraMaxM' | 'alturaMinM' | 'alturaMaxM' | 'areaMaxM2' | 'folgaLarguraM' | 'folgaAlturaM', titulo: string) => (
    <Input key={campo} title={titulo} aria-label={titulo} defaultValue={br(m[campo])} disabled={ocupado === m.id}
      onBlur={(e) => void salvarCampo(m, campo, e.target.value)} className="h-8 w-20 text-right text-xs" placeholder="—" />
  );

  return (
    <div className="flex flex-col gap-4">
      <CabecalhoPagina titulo="Modelos do robô" descricao="Quais modelos prontos o robô do WhatsApp pode vender sozinho." />
      <p className="text-xs text-muted-foreground">
        A Gabrielly grava o código de cada modelo pela API dela; aqui você só confere e liga a chave — não precisa digitar nenhum limite para ligar.
        Os limites abaixo são um teto opcional: em branco, o robô vende do jeito que o sistema já aceitaria pela tela, sem teto extra. Qualquer
        edição aqui desliga a chave de novo — ligue de novo depois de conferir.
      </p>
      <Mensagens erro={erro} />
      {modelos === null ? <p className="text-sm text-muted-foreground">Carregando…</p> : modelos.length === 0 ? (
        <Vazio>Nenhum modelo pronto cadastrado ainda.</Vazio>
      ) : (
        <div className="overflow-x-auto rounded-2xl border bg-card shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left">
              <tr>
                <th className="px-3 py-2">Modelo</th>
                <th className="px-3 py-2">Código</th>
                <th className="px-3 py-2 text-right">Larg. mín.</th>
                <th className="px-3 py-2 text-right">Larg. máx.</th>
                <th className="px-3 py-2 text-right">Alt. mín.</th>
                <th className="px-3 py-2 text-right">Alt. máx.</th>
                <th className="px-3 py-2 text-right">Área máx. (m²)</th>
                <th className="px-3 py-2 text-right">Folga larg.</th>
                <th className="px-3 py-2 text-right">Folga alt.</th>
                <th className="px-3 py-2">Robô pode vender</th>
              </tr>
            </thead>
            <tbody>
              {modelos.map((m) => (
                <tr key={m.id} className="border-t">
                  <td className="px-3 py-2">
                    {m.nome} <Badge className="ml-1">{m.tipo === 'CORTINA' ? 'Cortina' : 'Persiana'}</Badge>
                    {!m.completo && <Badge className="ml-1 border-amber-500/50">falta código</Badge>}
                  </td>
                  <td className="px-3 py-2">
                    <Input defaultValue={m.codigoRobo ?? ''} disabled={ocupado === m.id} onBlur={(e) => void salvarCampo(m, 'codigoRobo', e.target.value)}
                      className="h-8 w-28 font-mono text-xs uppercase" placeholder="ex.: ROLO-TS1" />
                  </td>
                  <td className="px-3 py-2 text-right">{campoNumero(m, 'larguraMinM', 'Largura mínima (m)')}</td>
                  <td className="px-3 py-2 text-right">{campoNumero(m, 'larguraMaxM', 'Largura máxima (m)')}</td>
                  <td className="px-3 py-2 text-right">{campoNumero(m, 'alturaMinM', 'Altura mínima (m)')}</td>
                  <td className="px-3 py-2 text-right">{campoNumero(m, 'alturaMaxM', 'Altura máxima (m)')}</td>
                  <td className="px-3 py-2 text-right">{m.tipo === 'PERSIANA' ? campoNumero(m, 'areaMaxM2', 'Área máxima (m²)') : <span className="text-muted-foreground">—</span>}</td>
                  <td className="px-3 py-2 text-right">{m.tipo === 'CORTINA' ? campoNumero(m, 'folgaLarguraM', 'Folga da largura (m)') : <span className="text-muted-foreground">—</span>}</td>
                  <td className="px-3 py-2 text-right">{m.tipo === 'CORTINA' ? campoNumero(m, 'folgaAlturaM', 'Folga da altura (m)') : <span className="text-muted-foreground">—</span>}</td>
                  <td className="px-3 py-2">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" className="size-5 accent-primary" checked={m.liberadoRobo} disabled={ocupado === m.id || (!m.liberadoRobo && !m.completo)}
                        onChange={() => void alternarLiberado(m)} />
                      {m.liberadoRobo ? 'Sim' : 'Não'}
                    </label>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

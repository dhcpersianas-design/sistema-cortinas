'use client';
import { Label } from '@/components/ui/label';
import { classeSelect, classeTextarea } from '@/components/cadastro/campos';
import { ALERTAS_COR, ROTULO_ALERTA_COR, chaveCor, coresDoProduto, lerListaCores, type AlertaCor, type CorProduto } from '@sistema/motor-calculo/navegador';

/**
 * Campo "Coleção / cor" do cadastro do produto (Gabriel, 01/12/2026).
 * Digitando as cores separadas por vírgula ou ponto e vírgula, cada uma vira uma opção do mesmo
 * produto e ganha um seletor de alerta (Disponível / Em falta / Fora de linha).
 * Sem separador o campo continua texto livre, como antes.
 */
export function CampoCores({ rotulo, texto, onTexto, alertas, onAlerta }: {
  rotulo: string;
  texto: string;
  onTexto: (v: string) => void;
  /** Alerta por cor (chave = chaveCor(nome)). */
  alertas: Record<string, AlertaCor>;
  onAlerta: (nome: string, a: AlertaCor) => void;
}) {
  const cores = lerListaCores(texto);
  const lista = cores.length >= 2;
  const emAlerta = cores.filter((c) => (alertas[chaveCor(c)] ?? 'DISPONIVEL') !== 'DISPONIVEL').length;
  return (
    <div className={`flex flex-col gap-1.5 ${lista ? 'sm:col-span-2' : ''}`}>
      <Label htmlFor="corColecao">{rotulo}</Label>
      <textarea id="corColecao" name="corColecao" rows={lista ? 2 : 1} value={texto} onChange={(e) => onTexto(e.target.value)}
        className={`${classeTextarea} min-h-0`} placeholder="Ex.: BRANCO; BEGE; PALHA; ROSA" />
      <span className="text-xs text-muted-foreground">
        Várias cores? Separe por vírgula ou ponto e vírgula. Cada uma vira uma opção deste produto e o vendedor escolhe a cor no orçamento.
      </span>
      {lista && (
        <div className="mt-1 rounded-md border bg-muted/30 p-3">
          <p className="mb-2 text-sm font-medium">
            {cores.length} cores nesta coleção{emAlerta ? ` · ${emAlerta} com alerta` : ''}
          </p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {cores.map((nome) => {
              const a = alertas[chaveCor(nome)] ?? 'DISPONIVEL';
              return (
                <li key={chaveCor(nome)} className="grid grid-cols-[0.625rem_minmax(0,1fr)_10.5rem] items-center gap-2">
                  <span className={`size-2.5 rounded-full ${COR_BOLINHA[a]}`} aria-hidden />
                  <span className="truncate text-sm font-medium" title={nome}>{nome}</span>
                  <select aria-label={`Alerta da cor ${nome}`} value={a} onChange={(e) => onAlerta(nome, e.target.value as AlertaCor)}
                    className={`${classeSelect} !h-9 !text-sm`}>
                    {ALERTAS_COR.map((x) => <option key={x} value={x}>{ROTULO_ALERTA_COR[x]}</option>)}
                  </select>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">
            Só o vendedor vê. Em falta: avisa no orçamento. Fora de linha: some da lista e o orçamento não pode ser enviado com ela.
          </p>
        </div>
      )}
    </div>
  );
}

export const COR_BOLINHA: Record<AlertaCor, string> = {
  DISPONIVEL: 'bg-emerald-500',
  EM_FALTA: 'bg-amber-500',
  FORA_DE_LINHA: 'bg-red-500',
};

/** Alertas guardados no produto, no formato do CampoCores. */
export function alertasIniciais(metadata: Record<string, unknown> | null | undefined): Record<string, AlertaCor> {
  return Object.fromEntries(coresDoProduto({ metadata: metadata ?? {} }).map((c: CorProduto) => [chaveCor(c.nome), c.alerta]));
}

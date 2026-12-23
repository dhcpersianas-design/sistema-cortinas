'use client';
/**
 * Pedidos para CONSULTA sem internet (Gabriel, 23/12/2026, fase 3 do uso offline): cópia só de leitura dos pedidos do vendedor.
 * A cópia vem pronta da API (GET /api/pedidos/pacote-offline), com os mesmos campos escondidos da tela online
 * (o cargo Presencial só recebe os pedidos dele, sem saldo, sinal nem forma de pagamento). Aqui nada é gravado de volta.
 */
import { gravar, ler, substituirTudo, todos } from './offline-db';
import { semAcento } from './texto';

export type PedidoLocal = {
  id: string; numero: string; titulo: string | null; status: string; clienteNome: string; vendedorNome: string;
  valorTotal: string; dataCompra: string; previsaoEntrega: string | null; instalacaoAgendada: string | null;
  instalacaoRealizada: string | null; nfeNumero: string | null; nfseNumero: string | null; aditivoAberto: unknown | null;
  [campo: string]: unknown;
};
export type ResumoLocal = {
  id: string; numero: string; titulo: string | null; status: string; clienteNome: string; vendedorNome: string;
  valorTotal: string; dataCompra: string; previsaoEntrega: string | null; instalacaoAgendada: string | null;
  aditivoAberto: boolean; semNota: boolean; atrasado: boolean;
};

/** Pacote baixado há menos disso é reaproveitado. */
const PACOTE_VALIDO_MS = 10 * 60_000;
const FINAIS = ['INSTALADO_CONCLUIDO', 'CANCELADO'];

export async function baixarPacotePedidos(forcar = false): Promise<number> {
  if (!forcar) {
    const quando = await ler<string>('meta', 'pedidosBaixadosLocal');
    if (quando && Date.now() - Date.parse(quando) < PACOTE_VALIDO_MS) return (await todos('pedidos')).length;
  }
  const r = await fetch('/api/pedidos/pacote-offline', { credentials: 'same-origin' });
  if (!r.ok) throw new Error(`Erro ${r.status}`);
  const { pedidos, geradoEm } = await r.json() as { pedidos: PedidoLocal[]; geradoEm: string };
  await substituirTudo('pedidos', pedidos);
  await gravar('meta', geradoEm, 'pedidosBaixadosEm');
  await gravar('meta', new Date().toISOString(), 'pedidosBaixadosLocal');
  return pedidos.length;
}

/** Quando a cópia foi tirada (ISO), para avisar "atualizada em…". */
export const copiaDosPedidosEm = () => ler<string>('meta', 'pedidosBaixadosEm');

export const pedidoLocal = (id: string) => ler<PedidoLocal>('pedidos', id);

const resumir = (p: PedidoLocal): ResumoLocal => ({
  id: p.id, numero: p.numero, titulo: p.titulo, status: p.status, clienteNome: p.clienteNome, vendedorNome: p.vendedorNome,
  valorTotal: p.valorTotal, dataCompra: p.dataCompra, previsaoEntrega: p.previsaoEntrega, instalacaoAgendada: p.instalacaoAgendada,
  aditivoAberto: Boolean(p.aditivoAberto),
  semNota: p.status === 'INSTALADO_CONCLUIDO' && !p.nfeNumero && !p.nfseNumero,
  atrasado: Boolean(p.previsaoEntrega) && String(p.previsaoEntrega).slice(0, 10) < new Date().toISOString().slice(0, 10) && !FINAIS.includes(p.status),
});

/** Mesma lista da tela: "ABERTOS" (em andamento), um status ou todos; busca sem acento por cliente, número e projeto. */
export async function listarPedidosLocal(q: string, status: string): Promise<ResumoLocal[]> {
  const termo = semAcento(q.trim());
  return (await todos<PedidoLocal>('pedidos'))
    .filter((p) => (status === 'ABERTOS' ? !FINAIS.includes(p.status) : !status || p.status === status))
    .filter((p) => !termo || semAcento(`${p.clienteNome} ${p.numero} ${p.titulo ?? ''}`).includes(termo))
    .sort((a, b) => String(b.dataCompra).localeCompare(String(a.dataCompra)))
    .map(resumir);
}

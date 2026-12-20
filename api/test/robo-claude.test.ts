import { afterEach, describe, expect, it } from 'vitest';
import { chamarClaude, usarFetchClaude } from '../src/whatsapp/robo/claude.js';

/**
 * chamarClaude (PR C, 19/12/2026): bloco extra `tabela` (tabela de códigos do robô), cacheado como o
 * manual, entre o manual e o contexto dinâmico da conversa (que nunca é cacheado). Sem rede real.
 */
afterEach(() => usarFetchClaude(null));

function simular() {
  const pedidos: { system: { type: string; text: string; cache_control?: unknown }[] }[] = [];
  usarFetchClaude((async (_url, init) => {
    pedidos.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200 });
  }) as typeof fetch);
  return pedidos;
}

describe('chamarClaude: bloco cacheado da tabela de códigos', () => {
  it('sem tabela: só manual (cacheado) + contexto (sem cache)', async () => {
    const pedidos = simular();
    await chamarClaude('sk-teste', { modelo: 'claude-x', sistema: 'MANUAL', contexto: 'CONTEXTO', ferramentas: [], mensagens: [] });
    const [p] = pedidos;
    expect(p!.system).toEqual([
      { type: 'text', text: 'MANUAL', cache_control: { type: 'ephemeral' } },
      { type: 'text', text: 'CONTEXTO' },
    ]);
  });

  it('com tabela: manual, tabela (as duas cacheadas) e por último o contexto (sem cache)', async () => {
    const pedidos = simular();
    await chamarClaude('sk-teste', { modelo: 'claude-x', sistema: 'MANUAL', tabela: 'TABELA', contexto: 'CONTEXTO', ferramentas: [], mensagens: [] });
    const [p] = pedidos;
    expect(p!.system).toEqual([
      { type: 'text', text: 'MANUAL', cache_control: { type: 'ephemeral' } },
      { type: 'text', text: 'TABELA', cache_control: { type: 'ephemeral' } },
      { type: 'text', text: 'CONTEXTO' },
    ]);
  });

  it('tabela vazia (string "") não vira bloco', async () => {
    const pedidos = simular();
    await chamarClaude('sk-teste', { modelo: 'claude-x', sistema: 'MANUAL', tabela: '', contexto: 'CONTEXTO', ferramentas: [], mensagens: [] });
    expect(pedidos[0]!.system).toHaveLength(2);
  });
});

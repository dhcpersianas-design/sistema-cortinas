import { describe, expect, it } from 'vitest';
import { PERMISSOES, permissoesDe } from '../src/auth/permissoes.js';

describe('matriz de permissões (2 perfis)', () => {
  it('ADMIN tem tudo', () => {
    expect(permissoesDe({ perfil: 'ADMIN', podeVerCustos: false }).size).toBe(PERMISSOES.length);
  });

  it('VENDEDOR: só o trabalho de campo, sem custos por padrão', () => {
    expect([...permissoesDe({ perfil: 'VENDEDOR', podeVerCustos: false })].sort()).toEqual([
      'calculo.usar', 'catalogo.ver', 'chat.usar', 'clientes.editar', 'clientes.ver', 'medicoes.proprias', 'orcamentos.enviar', 'orcamentos.excluir', 'orcamentos.proprios', 'pedidos.proprios', 'proposta.pdf', 'whatsapp.enviar',
    ]);
  });

  it('VENDEDOR com pode_ver_custos ganha só custos.ver', () => {
    const com = permissoesDe({ perfil: 'VENDEDOR', podeVerCustos: true });
    const sem = permissoesDe({ perfil: 'VENDEDOR', podeVerCustos: false });
    expect([...com].filter((p) => !sem.has(p))).toEqual(['custos.ver']);
  });

  it('GERENTE pode tudo, menos enviar pelo WhatsApp', () => {
    const g = permissoesDe({ perfil: 'GERENTE', podeVerCustos: false });
    expect(g.has('whatsapp.enviar')).toBe(false);
    // padrão dos interruptores: tudo, menos WhatsApp e a tela de permissões (só do Administrador)
    for (const p of PERMISSOES) if (p !== 'whatsapp.enviar' && p !== 'gerente.permissoes') expect(g.has(p), p).toBe(true);
    expect(g.has('gerente.permissoes')).toBe(false);
  });
});

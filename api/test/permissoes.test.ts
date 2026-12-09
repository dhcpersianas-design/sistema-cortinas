import { describe, expect, it } from 'vitest';
import { PERMISSOES, permissoesDe } from '../src/auth/permissoes.js';

describe('matriz de permissões (2 perfis)', () => {
  it('ADMIN tem tudo', () => {
    expect(permissoesDe({ perfil: 'ADMIN', podeVerCustos: false }).size).toBe(PERMISSOES.length);
  });

  it('VENDEDOR: só o trabalho de campo, sem custos por padrão', () => {
    expect([...permissoesDe({ perfil: 'VENDEDOR', podeVerCustos: false })].sort()).toEqual([
      'calculo.usar', 'catalogo.ver', 'chat.usar', 'clientes.editar', 'clientes.ver', 'medicoes.proprias', 'orcamentos.enviar', 'orcamentos.proprios', 'pedidos.proprios', 'proposta.enviar',
    ]);
  });

  it('VENDEDOR com pode_ver_custos ganha só custos.ver', () => {
    const com = permissoesDe({ perfil: 'VENDEDOR', podeVerCustos: true });
    const sem = permissoesDe({ perfil: 'VENDEDOR', podeVerCustos: false });
    expect([...com].filter((p) => !sem.has(p))).toEqual(['custos.ver']);
  });

  it('GERENTE faz o operacional e vê custo, mas não envia proposta, não altera preço nem mexe na administração', () => {
    const g = permissoesDe({ perfil: 'GERENTE', podeVerCustos: false });
    expect(g.has('custos.ver')).toBe(true);
    for (const p of ['usuarios.gerenciar', 'precos.editar', 'margem.liberar_vermelho', 'proposta.enviar', 'logs.exportar', 'backups.gerenciar', 'parametros.editar'] as const) expect(g.has(p)).toBe(false);
  });
});

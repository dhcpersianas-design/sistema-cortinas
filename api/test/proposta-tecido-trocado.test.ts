import { describe, expect, it } from 'vitest';
import { descreverItem } from '../src/orcamentos/proposta.js';

const base = {
  tipo: 'CORTINA' as const, descricaoComercial: 'Cortina Wave (2,00 m x 2,50 m)', larguraProducao: '2', alturaProducao: '2.5',
  entrada: { confeccao: 'WAVE', numFolhas: 2, tecido: { sku: 'TEC-A' } },
  componentes: [{ sku: 'TEC-B', descricao: 'Tecido B - 3,00 MT' }],
} as never;

describe('PDF: tecido trocado em modelo pronto', () => {
  it('mostra o tecido novo', () => {
    const r = descreverItem({ ...(base as object), ajustes: [{ tipo: 'SUBSTITUIR', sku: 'TEC-A', novoSku: 'TEC-B' }] } as never);
    expect(r.detalhes.find((d) => d.rotulo === 'Tecido')?.valor).toBe('Tecido B');
  });
});

import { describe, expect, it } from 'vitest';
import { nomeArquivoSeguro, contentDisposition, nomeArquivoProposta, siglaEmpresa } from '../src/orcamentos/nome-arquivo.js';

describe('nome do PDF do orçamento', () => {
  it('monta DHC-Cliente-Ref-orc-ano-NNNN-versão N', () => {
    expect(nomeArquivoProposta({ empresa: 'DHC Persianas', cliente: 'João da Silva', codigo: 'ORC-2026-0008', versao: 17 }))
      .toBe('DHC-João da Silva-Ref-orc-2026-0008-versão 17');
  });
  it('empresa com código de numeração mantém o código', () => {
    expect(nomeArquivoProposta({ empresa: 'Casa Nova Cortinas', cliente: 'Ana', codigo: 'ORC-062006.3', versao: 1 }))
      .toBe('CASA-Ana-Ref-orc-062006.3-versão 1');
    expect(siglaEmpresa('Persianas Silva')).toBe('PS');
  });
  it('limpa caracteres inválidos e limita o tamanho', () => {
    const n = nomeArquivoProposta({ empresa: 'DHC', cliente: 'A/B:C*"?<>|' + 'x'.repeat(100), codigo: 'ORC-2026-0001', versao: 2 });
    expect(n).not.toMatch(/[\\/:*?"<>|]/);
    expect(n.length).toBeLessThan(90);
  });
  it('cabeçalho com UTF-8 (RFC 5987) e alternativa ASCII', () => {
    const h = contentDisposition('inline', 'DHC-João-Ref-orc-2026-0008-versão 17');
    expect(h).toContain('filename="DHC-Joao-Ref-orc-2026-0008-versao 17.pdf"');
    expect(h).toContain("filename*=UTF-8''DHC-Jo%C3%A3o-Ref-orc-2026-0008-vers%C3%A3o%2017.pdf");
  });
});

describe('nome seguro e sigla', () => {
  it('tira acento para o compartilhar do celular', () => {
    expect(nomeArquivoSeguro('DHC-João-Ref-orc-2026-0054-versão 1.pdf')).toBe('DHC-Joao-Ref-orc-2026-0054-versao 1.pdf');
  });
  it('junta letras soltas na sigla', () => {
    expect(siglaEmpresa('D.H.C Persianas')).toBe('DHC');
    expect(siglaEmpresa('D H C')).toBe('DHC');
  });
});

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

/** Na imagem de produção o documento vai para api/assets; no repositório ele mora em docs/. */
const CAMINHOS = [
  fileURLToPath(new URL('../../assets/api-gabrielly.md', import.meta.url)),
  fileURLToPath(new URL('../../../docs/api-gabrielly.md', import.meta.url)),
];

export async function lerDocumentoApi(): Promise<string> {
  for (const c of CAMINHOS) {
    try { return await readFile(c, 'utf8'); } catch { /* tenta o próximo */ }
  }
  throw new Error('Documento da API não encontrado.');
}

// Confere se as migrações feitas DEPOIS da versão de retorno (0.0.165, última migração 0099)
// são "só acrescentam": só assim a versão antiga continua funcionando com o banco já atualizado.
// Uso: node deploy/verificar-retorno.mjs [ultima-migracao-da-versao-de-retorno]   (padrão 0099)
import { readdirSync, readFileSync } from 'node:fs';
const limite = Number(process.argv[2] ?? 99);
const pasta = new URL('../api/db/migracoes/', import.meta.url);
const perigos = [
  [/\bDROP\s+(TABLE|COLUMN|CONSTRAINT|INDEX)\b/i, 'apaga estrutura que a versão antiga usa'],
  [/\bRENAME\b/i, 'renomeia tabela ou coluna'],
  [/\bALTER\s+COLUMN\b[^;]*\bSET\s+NOT\s+NULL\b/i, 'torna coluna obrigatória'],
  [/\bALTER\s+COLUMN\b[^;]*\bTYPE\b/i, 'muda o tipo de uma coluna'],
  [/\bADD\s+COLUMN\b(?![^;,]*\bDEFAULT\b)[^;,]*\bNOT\s+NULL\b/i, 'coluna nova obrigatória e sem valor padrão (INSERT da versão antiga falha)'],
  [/\bADD\s+CONSTRAINT\b|\bCREATE\s+UNIQUE\s+INDEX\b/i, 'nova restrição que a versão antiga pode violar'],
  [/\b(DELETE\s+FROM|TRUNCATE|UPDATE)\b/i, 'altera dados existentes (conferir à mão)'],
];
let problemas = 0, total = 0;
for (const f of readdirSync(pasta).filter((x) => /^\d{4}_.+\.sql$/.test(x)).sort()) {
  if (Number(f.slice(0, 4)) <= limite) continue;
  total++;
  const sql = readFileSync(new URL(f, pasta), 'utf-8').replace(/--.*$/gm, '');
  for (const [re, motivo] of perigos) if (re.test(sql)) { problemas++; console.log(`ATENÇÃO ${f}: ${motivo}`); }
}
console.log(total ? `${total} migração(ões) após ${String(limite).padStart(4, '0')} conferida(s); ${problemas} alerta(s).` : 'Nenhuma migração nova após a versão de retorno.');
process.exit(problemas ? 1 : 0);

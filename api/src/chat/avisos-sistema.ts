import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';
import { publicar } from './barramento.js';
import { SISTEMA_ID, SISTEMA_NOME, SISTEMA_PERFIL } from './canais.js';
import { ETIQUETAS, type SetorEtiqueta } from './etiquetas.js';

/**
 * Aviso do SISTEMA no chat interno (Gabriel, 16/12/2026). Qualquer módulo chama esta função para publicar um aviso:
 *   await publicarAvisoSistema(db, { lojaId, setor: 'FINANCEIRO', texto: 'Conta X vence em 18/12 (R$ 350,00)' });
 * A mensagem sai com remetente "Sistema" e a etiqueta do setor, nos canais do setor (FINANCEIRO: #Financeiro e #Geral).
 * Sempre da empresa informada (loja_id): nunca aparece em outra empresa. Só o Presidente enxerga canais.
 * Devolve os ids das mensagens criadas (uma por canal).
 */
export async function publicarAvisoSistema(
  db: Banco,
  { lojaId, setor, texto, canais }: { lojaId: string; setor: SetorEtiqueta; texto: string; canais?: readonly string[] },
): Promise<string[]> {
  const corpo = texto.trim().slice(0, 4000);
  if (!corpo) return [];
  const destinos = canais ?? ETIQUETAS[setor].canais;
  const ids: string[] = [];
  for (const canal of destinos) {
    const { rows } = await db.execute(sql`INSERT INTO chat_mensagens (loja_id, conversa, autor_id, autor_nome, autor_perfil, texto, etiqueta)
      VALUES (${lojaId}, ${canal}, ${SISTEMA_ID}, ${SISTEMA_NOME}, ${SISTEMA_PERFIL}, ${corpo}, ${setor}) RETURNING id`);
    const id = String((rows[0] as { id: string | number }).id);
    ids.push(id);
    publicar({ tipo: 'msg', lojaId, conversa: canal, dados: { id, mencoes: [] } });
  }
  return ids;
}

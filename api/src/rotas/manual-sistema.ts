import type { FastifyInstance } from 'fastify';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { exigir } from '../auth/plugin.js';

/**
 * Manual do Sistema (PDF) para consulta no menu lateral, categoria Ajuda (Gabriel, 13/12/2026).
 * Arquivo em api/assets/manuais/manual-sistema.pdf (entra na imagem do deploy). Qualquer pessoa logada abre.
 * Para publicar uma nova versão: troque o PDF e suba MANUAL_SISTEMA_VERSAO / MANUAL_SISTEMA_REFERE_SE aqui (ver erp-manual-sistema.md).
 * O manual do robô segue fora do sistema (rotas/manual-robo.ts desativado).
 */
export const MANUAL_SISTEMA_VERSAO = 'v3.0';
export const MANUAL_SISTEMA_REFERE_SE = '0.0.79';
const ARQUIVO = fileURLToPath(new URL('../../assets/manuais/manual-sistema.pdf', import.meta.url));
/** 0.0.96: documento complementar (só o que mudou desde a 0.0.79, escrito para o Funcionário). O v3.0 acima continua sendo o manual base. */
export const MANUAL_COMPLEMENTO_VERSAO = 'v3.12';
export const MANUAL_COMPLEMENTO_REFERE_SE = '0.0.116';
const ARQUIVO_COMPLEMENTO = fileURLToPath(new URL('../../assets/manuais/manual-sistema-complemento.pdf', import.meta.url));

export async function rotasManualSistema(app: FastifyInstance) {
  const pre = { preHandler: exigir() };

  app.get('/api/manual-sistema/info', pre, async () => ({ versao: MANUAL_SISTEMA_VERSAO, sistema: MANUAL_SISTEMA_REFERE_SE }));

  app.get('/api/manual-sistema', pre, async (_req, res) => {
    const pdf = await readFile(ARQUIVO).catch(() => null);
    if (!pdf) return res.code(404).send({ erro: 'Manual não encontrado no servidor.' });
    const nome = `Manual do Sistema DHC - ${MANUAL_SISTEMA_VERSAO} - Sistema ${MANUAL_SISTEMA_REFERE_SE}.pdf`;
    return res.header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `inline; filename="${nome}"`)
      .header('Cache-Control', 'private, no-store')
      .send(pdf);
  });

  app.get('/api/manual-sistema/complemento', pre, async (_req, res) => {
    const pdf = await readFile(ARQUIVO_COMPLEMENTO).catch(() => null);
    if (!pdf) return res.code(404).send({ erro: 'Documento complementar não encontrado no servidor.' });
    const nome = `Manual do Sistema DHC - ${MANUAL_COMPLEMENTO_VERSAO} - Atualizacoes desde 0.0.79 - Sistema ${MANUAL_COMPLEMENTO_REFERE_SE}.pdf`;
    return res.header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `inline; filename="${nome}"`)
      .header('Cache-Control', 'private, no-store')
      .send(pdf);
  });
}

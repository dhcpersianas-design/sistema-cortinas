import type { FastifyInstance } from 'fastify';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { exigir } from '../auth/plugin.js';

/**
 * Manual de Treinamento do Robô Orçamentista (PDF) no card Equipe (Gabriel, 09/12/2026).
 * O arquivo fica em api/assets/manuais/manual-robo.pdf (entra na imagem do deploy). Para publicar uma nova versão do manual:
 * troque o PDF e suba MANUAL_ROBO_VERSAO/MANUAL_ROBO_SISTEMA aqui (ver erp-manual-robo.md). Só quem pode abrir a Equipe.
 */
export const MANUAL_ROBO_VERSAO = 'v1.2';
export const MANUAL_ROBO_SISTEMA = '0.0.63';
const ARQUIVO = fileURLToPath(new URL('../../assets/manuais/manual-robo.pdf', import.meta.url));

export async function rotasManualRobo(app: FastifyInstance) {
  const pre = { preHandler: exigir('usuarios.gerenciar') };

  app.get('/api/manual-robo/info', pre, async () => ({ versao: MANUAL_ROBO_VERSAO, sistema: MANUAL_ROBO_SISTEMA }));

  app.get('/api/manual-robo', pre, async (_req, res) => {
    const pdf = await readFile(ARQUIVO).catch(() => null);
    if (!pdf) return res.code(404).send({ erro: 'Manual não encontrado no servidor.' });
    const nome = `Manual do Robo Orcamentista - ${MANUAL_ROBO_VERSAO} - Sistema ${MANUAL_ROBO_SISTEMA}.pdf`;
    return res.header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `inline; filename="${nome}"`)
      .header('Cache-Control', 'private, no-store')
      .send(pdf);
  });
}

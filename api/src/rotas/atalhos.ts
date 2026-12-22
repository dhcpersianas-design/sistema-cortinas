import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { lojas } from '../db/schema.js';
import { exigir } from '../auth/plugin.js';
import { registrar } from '../auditoria/servico.js';

/**
 * Atalhos de teclado (Gabriel, 22/12/2026): valem para a empresa toda. A API guarda só o que foi trocado
 * (id da ação -> "Alt+X"; "" = ação sem atalho); o padrão e a lista de ações ficam em web/lib/atalhos.ts.
 * Qualquer conta logada lê; só quem pode editar parâmetros (Presidente) grava.
 */
const TECLA = /^Alt\+(Shift\+)?([A-Z0-9])$/;
const corpo = z.object({
  teclas: z.record(z.string().regex(/^[a-z0-9-]{1,40}$/), z.union([z.literal(''), z.string().regex(TECLA)])),
}).refine((c) => Object.keys(c.teclas).length <= 80, 'Atalhos demais.');

export async function rotasAtalhos(app: FastifyInstance) {
  async function ler(lojaId: string): Promise<Record<string, string>> {
    const [l] = await app.db.select({ t: lojas.atalhosTeclado }).from(lojas).where(eq(lojas.id, lojaId));
    const p = corpo.safeParse({ teclas: l?.t ?? {} });
    return p.success ? p.data.teclas : {};
  }

  app.get('/api/atalhos', { preHandler: exigir() }, async (req) => ({ teclas: await ler(req.usuario!.lojaId) }));

  app.put('/api/atalhos', { preHandler: exigir('parametros.editar') }, async (req, res) => {
    const c = corpo.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: 'Atalhos inválidos. Use Alt + letra ou número.' });
    const usadas = Object.values(c.data.teclas).filter(Boolean);
    if (new Set(usadas).size !== usadas.length) return res.code(400).send({ erro: 'Duas ações estão com a mesma tecla.' });
    await app.db.update(lojas).set({ atalhosTeclado: c.data.teclas }).where(eq(lojas.id, req.usuario!.lojaId));
    await registrar(app.db, {
      tipo: 'SISTEMA', acao: 'Atalhos de teclado alterados', alvo: `${usadas.length} atalhos personalizados`,
      usuario: { id: req.usuario!.id, nome: req.usuario!.nome, perfil: req.usuario!.perfil, lojaId: req.usuario!.lojaId }, ip: req.ip,
    }, app.log);
    return { teclas: c.data.teclas };
  });
}

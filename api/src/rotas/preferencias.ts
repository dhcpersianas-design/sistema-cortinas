import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { usuarios } from '../db/schema.js';
import { exigir } from '../auth/plugin.js';

/**
 * Tela inicial de cada usuário (Gabriel, 30/11/2026): menus favoritos no topo, na ordem que ele escolher,
 * e a ordem dos demais menus. Vale para qualquer perfil; cada um mexe só na própria tela.
 * O aparelho guarda uma cópia (sem internet na obra) e manda para cá quando volta a conexão:
 * fica a versão mais recente (atualizadoEm).
 */
const idMenu = z.string().trim().min(1).max(40).regex(/^[a-z0-9-]+$/);
const corpo = z.object({
  favoritos: z.array(idMenu).max(50),
  ordem: z.array(idMenu).max(50),
  atualizadoEm: z.string().datetime({ offset: true }),
});
export type PreferenciasMenu = z.infer<typeof corpo>;

export async function rotasPreferencias(app: FastifyInstance) {
  async function ler(usuarioId: string): Promise<PreferenciasMenu | null> {
    const [u] = await app.db.select({ p: usuarios.preferenciasMenu }).from(usuarios).where(eq(usuarios.id, usuarioId));
    const p = corpo.safeParse(u?.p);
    return p.success ? p.data : null;
  }

  app.get('/api/preferencias/menu', { preHandler: exigir() }, async (req) => ({ preferencias: await ler(req.usuario!.id) }));

  app.put('/api/preferencias/menu', { preHandler: exigir() }, async (req, res) => {
    const c = corpo.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: 'Preferências do menu inválidas.' });
    const dados = { ...c.data, favoritos: [...new Set(c.data.favoritos)], ordem: [...new Set(c.data.ordem)] };
    // Um aparelho que ficou sem internet não desfaz uma mudança mais nova feita em outro.
    const atual = await ler(req.usuario!.id);
    if (atual && Date.parse(atual.atualizadoEm) > Date.parse(dados.atualizadoEm)) return { preferencias: atual, ignorado: true };
    await app.db.update(usuarios).set({ preferenciasMenu: dados }).where(eq(usuarios.id, req.usuario!.id));
    return { preferencias: dados };
  });
}

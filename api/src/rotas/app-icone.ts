import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { pode } from '../auth/permissoes.js';
import { idUuid } from '../cadastros/campos.js';
import { dimensoesDaImagem, tipoDaImagem } from '../empresas/identidade.js';

/**
 * Ícone do app instalado (celular e computador), POR EMPRESA (Gabriel, 13/12/2026). O Presidente de cada empresa troca o seu.
 * Sem ícone enviado = padrão (DEV). GET /:lojaId/:tam é público de propósito: o aparelho busca o ícone sem sessão.
 */
const corpo = z.object({ icone512: z.string().min(20).max(900_000), icone192: z.string().min(20).max(300_000) });

export async function rotasAppIcone(app: FastifyInstance) {
  const admin = { preHandler: exigir('usuarios.gerenciar'), bodyLimit: 1_500_000 };

  /** Da empresa de quem está logado (sem login: vazio). Serve o layout, o manifest e a tela de troca. */
  app.get('/api/app-icone/info', async (req, res) => {
    const u = req.usuario;
    if (!u) return res.header('cache-control', 'no-store').send({ lojaId: null, versao: 0, personalizado: false, podeAlterar: false });
    const { rows } = await app.db.execute(sql`SELECT app_icone_versao AS versao, (app_icone512 IS NOT NULL) AS pers FROM lojas WHERE id = ${u.lojaId}`);
    const r = rows[0] as { versao: number; pers: boolean } | undefined;
    return res.header('cache-control', 'no-store').send({ lojaId: u.lojaId, versao: r?.versao ?? 0, personalizado: !!r?.pers, podeAlterar: pode(u, 'usuarios.gerenciar') });
  });

  app.get('/api/app-icone/:lojaId/:tam', async (req, res) => {
    const { lojaId, tam } = req.params as { lojaId: string; tam: string };
    if ((tam !== '512' && tam !== '192') || !idUuid.safeParse(lojaId).success) return res.code(404).send({ erro: 'Ícone não encontrado.' });
    const { rows } = await app.db.execute(sql`SELECT app_icone512 AS a, app_icone192 AS b FROM lojas WHERE id = ${lojaId}`);
    const r = rows[0] as { a: Buffer | null; b: Buffer | null } | undefined;
    const img = tam === '512' ? r?.a : r?.b;
    if (!img) return res.code(404).send({ erro: 'Sem ícone personalizado.' });
    return res.header('content-type', 'image/png').header('cache-control', 'public, max-age=300').send(img);
  });

  app.put('/api/app-icone', admin, async (req, res) => {
    const c = corpo.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: 'Escolha uma imagem PNG ou JPG.' });
    const b512 = Buffer.from(c.data.icone512, 'base64');
    const b192 = Buffer.from(c.data.icone192, 'base64');
    for (const [b, lado] of [[b512, 512], [b192, 192]] as const) {
      const d = tipoDaImagem(b) === 'image/png' ? dimensoesDaImagem(b) : null;
      if (!d || d.width !== lado || d.height !== lado) return res.code(400).send({ erro: 'Imagem inválida. Escolha outra.' });
    }
    await app.db.execute(sql`UPDATE lojas SET app_icone512 = ${b512}, app_icone192 = ${b192}, app_icone_versao = app_icone_versao + 1 WHERE id = ${req.usuario!.lojaId}`);
    return { ok: true };
  });

  app.delete('/api/app-icone', admin, async (req) => {
    await app.db.execute(sql`UPDATE lojas SET app_icone512 = NULL, app_icone192 = NULL, app_icone_versao = app_icone_versao + 1 WHERE id = ${req.usuario!.lojaId}`);
    return { ok: true };
  });
}

import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import type { UsuarioSessao } from '../auth/sessao.js';
import { pode } from '../auth/permissoes.js';
import { dimensoesDaImagem, tipoDaImagem } from '../empresas/identidade.js';

/**
 * Ícone do app que se instala no celular (PWA). Um só para o sistema todo (o manifest é lido antes do login, quando
 * ainda não se sabe a empresa). Só o Presidente da empresa mais antiga (DHC) troca. Sem ícone enviado = padrão (DEV).
 * GET /info e GET /:tam são públicos de propósito: o celular os lê sem sessão.
 */
const corpo = z.object({ icone512: z.string().min(20).max(900_000), icone192: z.string().min(20).max(300_000) });

export async function rotasAppIcone(app: FastifyInstance) {
  async function podeAlterar(req: { usuario: UsuarioSessao | null }): Promise<boolean> {
    const u = req.usuario;
    if (!u || !pode(u, 'usuarios.gerenciar')) return false;
    const { rows } = await app.db.execute(sql`SELECT loja_padrao() AS id`);
    return String((rows[0] as { id: string }).id) === u.lojaId;
  }

  app.get('/api/app-icone/info', async (req, res) => {
    const { rows } = await app.db.execute(sql`SELECT versao FROM app_icone WHERE id = 1`);
    const r = rows[0] as { versao: number } | undefined;
    return res.header('cache-control', 'no-store').send({ personalizado: !!r, versao: r?.versao ?? 0, podeAlterar: await podeAlterar(req) });
  });

  app.get('/api/app-icone/:tam', async (req, res) => {
    const { tam } = req.params as { tam: string };
    if (tam !== '512' && tam !== '192') return res.code(404).send({ erro: 'Tamanho inválido.' });
    const { rows } = await app.db.execute(sql`SELECT png512, png192 FROM app_icone WHERE id = 1`);
    const r = rows[0] as { png512: Buffer; png192: Buffer } | undefined;
    if (!r) return res.code(404).send({ erro: 'Sem ícone personalizado.' });
    return res.header('content-type', 'image/png').header('cache-control', 'public, max-age=300').send(tam === '512' ? r.png512 : r.png192);
  });

  app.put('/api/app-icone', { preHandler: exigir('usuarios.gerenciar'), bodyLimit: 1_500_000 }, async (req, res) => {
    if (!(await podeAlterar(req))) return res.code(403).send({ erro: 'Só o Presidente da empresa principal troca o ícone do app.' });
    const c = corpo.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: 'Escolha uma imagem PNG ou JPG.' });
    const b512 = Buffer.from(c.data.icone512, 'base64');
    const b192 = Buffer.from(c.data.icone192, 'base64');
    for (const [b, lado] of [[b512, 512], [b192, 192]] as const) {
      const d = tipoDaImagem(b) === 'image/png' ? dimensoesDaImagem(b) : null;
      if (!d || d.width !== lado || d.height !== lado) return res.code(400).send({ erro: 'Imagem inválida. Escolha outra.' });
    }
    await app.db.execute(sql`INSERT INTO app_icone (id, png512, png192, versao, atualizado_em) VALUES (1, ${b512}, ${b192}, 1, NOW())
      ON CONFLICT (id) DO UPDATE SET png512 = EXCLUDED.png512, png192 = EXCLUDED.png192, versao = app_icone.versao + 1, atualizado_em = NOW()`);
    return { ok: true };
  });

  app.delete('/api/app-icone', { preHandler: exigir('usuarios.gerenciar') }, async (req, res) => {
    if (!(await podeAlterar(req))) return res.code(403).send({ erro: 'Só o Presidente da empresa principal troca o ícone do app.' });
    await app.db.execute(sql`DELETE FROM app_icone WHERE id = 1`);
    return { ok: true };
  });
}

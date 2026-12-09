import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { pode } from '../auth/permissoes.js';
import { mensagemErro } from '../cadastros/campos.js';

/**
 * Mensagens rápidas para o WhatsApp (Gabriel, 01/12/2026). Mensagens prontas e numeradas na ordem
 * de envio, para o cliente que chega por anúncio quando ninguém pode atender na hora.
 * Todos os usuários leem (o service worker guarda uma cópia para usar sem internet);
 * só o administrador cria, edita, reordena e exclui (`parametros.editar`).
 */
const corpo = z.object({
  titulo: z.string().trim().min(1, 'Dê um título à mensagem (ex.: Boas-vindas).').max(60, 'O título tem no máximo 60 letras.'),
  texto: z.string().trim().min(1, 'Escreva o texto da mensagem.').max(1500, 'A mensagem tem no máximo 1.500 letras.'),
});
const corpoOrdem = z.object({ ids: z.array(z.uuid()).min(1).max(200) });

type Mensagem = { id: string; ordem: number; titulo: string; texto: string; atualizadoEm: string };

export async function rotasMensagensRapidas(app: FastifyInstance) {
  const editar = { preHandler: exigir('parametros.editar') };

  async function listar(lojaId: string): Promise<Mensagem[]> {
    const { rows } = await app.db.execute(sql`SELECT id, ordem, titulo, texto, atualizado_em AS "atualizadoEm"
      FROM mensagens_rapidas WHERE loja_id = ${lojaId} ORDER BY ordem, criado_em`);
    return rows as Mensagem[];
  }

  app.get('/api/mensagens-rapidas', { preHandler: exigir('orcamentos.proprios') }, async (req) => {
    const u = req.usuario!;
    const { rows } = await app.db.execute(sql`SELECT nome, instagram FROM lojas WHERE id = ${u.lojaId}`);
    const loja = rows[0] as { nome: string; instagram: string | null } | undefined;
    return {
      mensagens: await listar(u.lojaId),
      variaveis: { loja: loja?.nome ?? '', instagram: loja?.instagram ?? '', vendedor: u.nome.trim().split(/\s+/)[0] ?? '' },
      editar: pode(u, 'parametros.editar'),
    };
  });

  app.post('/api/mensagens-rapidas', editar, async (req, res) => {
    const c = corpo.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    const lojaId = req.usuario!.lojaId;
    // Mensagem nova entra no fim da sequência.
    const { rows } = await app.db.execute(sql`INSERT INTO mensagens_rapidas (loja_id, ordem, titulo, texto)
      VALUES (${lojaId}, (SELECT COALESCE(MAX(ordem), 0) + 1 FROM mensagens_rapidas WHERE loja_id = ${lojaId}), ${c.data.titulo}, ${c.data.texto})
      RETURNING id`);
    return res.code(201).send({ id: (rows[0] as { id: string }).id, mensagens: await listar(lojaId) });
  });

  // Antes de /:id para "ordem" não ser lido como id.
  app.put('/api/mensagens-rapidas/ordem', editar, async (req, res) => {
    const c = corpoOrdem.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: 'Ordem das mensagens inválida.' });
    const lojaId = req.usuario!.lojaId;
    const atuais = await listar(lojaId);
    const ids = c.data.ids;
    // Precisa vir a lista completa, sem repetir (outro aparelho pode ter criado ou excluído uma mensagem).
    if (new Set(ids).size !== ids.length || ids.length !== atuais.length || !atuais.every((m) => ids.includes(m.id))) {
      return res.code(409).send({ erro: 'As mensagens mudaram em outro aparelho. Recarregue a tela e organize de novo.', mensagens: atuais });
    }
    await app.db.transaction(async (tx) => {
      for (const [i, id] of ids.entries()) {
        await tx.execute(sql`UPDATE mensagens_rapidas SET ordem = ${i + 1}, atualizado_em = NOW() WHERE id = ${id} AND loja_id = ${lojaId}`);
      }
    });
    return { mensagens: await listar(lojaId) };
  });

  app.put<{ Params: { id: string } }>('/api/mensagens-rapidas/:id', editar, async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Mensagem não encontrada.' });
    const c = corpo.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    const lojaId = req.usuario!.lojaId;
    const { rows } = await app.db.execute(sql`UPDATE mensagens_rapidas SET titulo = ${c.data.titulo}, texto = ${c.data.texto}, atualizado_em = NOW()
      WHERE id = ${req.params.id} AND loja_id = ${lojaId} RETURNING id`);
    if (!rows.length) return res.code(404).send({ erro: 'Mensagem não encontrada.' });
    return { mensagens: await listar(lojaId) };
  });

  app.delete<{ Params: { id: string } }>('/api/mensagens-rapidas/:id', editar, async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Mensagem não encontrada.' });
    const lojaId = req.usuario!.lojaId;
    const { rows } = await app.db.execute(sql`DELETE FROM mensagens_rapidas WHERE id = ${req.params.id} AND loja_id = ${lojaId} RETURNING id`);
    if (!rows.length) return res.code(404).send({ erro: 'Mensagem não encontrada.' });
    // Renumera para a sequência continuar 1, 2, 3...
    await app.db.execute(sql`UPDATE mensagens_rapidas m SET ordem = n.pos FROM (
        SELECT id, ROW_NUMBER() OVER (ORDER BY ordem, criado_em) AS pos FROM mensagens_rapidas WHERE loja_id = ${lojaId}
      ) n WHERE m.id = n.id AND m.ordem <> n.pos`);
    return { mensagens: await listar(lojaId) };
  });
}

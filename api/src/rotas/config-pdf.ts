import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { mensagemErro } from '../cadastros/campos.js';
import { CORES_PADRAO } from '../orcamentos/proposta-modelos.js';
import { gerarPdfConfigurado, lerConfigPdf, previaProposta } from '../orcamentos/config-pdf.js';

/**
 * CONFIGURAR PDF (Gabriel, 06/12/2026). Só o administrador (`parametros.editar`), uma configuração por empresa:
 * layout do PDF da proposta (Atual, Executivo ou Cartões), cores com seletor, efeito degradê ou cor lisa e selo.
 * Nada muda até ele salvar: cada empresa nasce no layout Atual (o PDF de sempre).
 */
const cor = z.string().trim().toUpperCase().regex(/^#[0-9A-F]{6}$/, 'Cor inválida. Use o seletor de cores.');
const corpoConfig = z.object({
  sigla: z.string().trim().toUpperCase().max(6, 'O selo tem no máximo 6 letras.').regex(/^[A-Z0-9&]*$/, 'O selo aceita só letras e números.'),
  layout: z.enum(['ATUAL', 'EXECUTIVO', 'CARTOES', 'FICHA', 'FORMAL', 'PREMIUM']),
  corPrincipal: cor,
  corDestaque: cor,
  efeito: z.enum(['LISO', 'DEGRADE']),
  corEscura: cor.nullish().transform((v) => v ?? null),
  corFundo: cor.nullish().transform((v) => v ?? null),
});

export async function rotasConfigPdf(app: FastifyInstance) {
  const editar = { preHandler: exigir('parametros.editar') };
  const resposta = async (lojaId: string) => ({ ...(await lerConfigPdf(app.db, lojaId)), coresPadrao: CORES_PADRAO });

  app.get('/api/config-pdf', editar, async (req) => resposta(req.usuario!.lojaId));

  app.put('/api/config-pdf', editar, async (req, res) => {
    const c = corpoConfig.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    const lojaId = req.usuario!.lojaId;
    await lerConfigPdf(app.db, lojaId); // garante a linha da loja
    const v = c.data;
    await app.db.execute(sql`UPDATE config_pdf SET sigla = ${v.sigla}, layout = ${v.layout}, cor_principal = ${v.corPrincipal},
      cor_destaque = ${v.corDestaque}, efeito = ${v.efeito}, cor_escura = ${v.corEscura}, cor_fundo = ${v.corFundo}, atualizado_em = NOW() WHERE loja_id = ${lojaId}`);
    return resposta(lojaId);
  });

  /** Prévia com dados fictícios e o que está na tela (ainda sem salvar). */
  app.post('/api/config-pdf/previa.pdf', editar, async (req, res) => {
    const c = corpoConfig.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    const dados = previaProposta();
    dados.loja = (await lerConfigPdf(app.db, req.usuario!.lojaId)).loja;
    const pdf = await gerarPdfConfigurado(dados, c.data);
    return res.header('content-type', 'application/pdf')
      .header('content-disposition', 'inline; filename="previa-proposta.pdf"')
      .header('cache-control', 'no-store')
      .send(pdf);
  });
}

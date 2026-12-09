import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import {
  GRUPOS_INTERRUPTORES, INTERRUPTORES, carregarInterruptores, chaveValida, estadoAtual, padraoDe,
} from '../auth/interruptores.js';
import { registrar } from '../auditoria/servico.js';

/**
 * Tela "Permissões do Gerente Geral" (Gabriel, 09/12/2026). SÓ o Administrador vê e edita: a permissão `gerente.permissoes`
 * só o ADMIN tem, e nenhum interruptor a concede. Cada mudança vai para o log de auditoria (quem, o quê, antes e depois).
 */
export async function rotasPermissoesGerente(app: FastifyInstance) {
  const soAdmin = { preHandler: exigir('gerente.permissoes') };

  function tela() {
    const atual = estadoAtual();
    return {
      grupos: GRUPOS_INTERRUPTORES.map((g) => ({
        id: g.id, nome: g.nome,
        itens: INTERRUPTORES.filter((i) => i.grupo === g.id).map((i) => ({
          chave: i.chave, nome: i.nome, ajuda: i.ajuda, padrao: i.padrao, ligado: atual.get(i.chave) ?? i.padrao,
        })),
      })),
    };
  }
  const rotulo = (b: boolean) => (b ? 'ligado' : 'desligado');
  const nomeDe = (c: string) => INTERRUPTORES.find((i) => i.chave === c)!.nome;

  app.get('/api/permissoes-gerente', soAdmin, async () => {
    await carregarInterruptores(app.db);
    return tela();
  });

  // Salva só as chaves enviadas ({ chave: true|false }). Só grava no banco o que difere do padrão.
  app.put('/api/permissoes-gerente', soAdmin, async (req, res) => {
    const corpo = z.object({ itens: z.record(z.string(), z.boolean()) }).safeParse(req.body);
    if (!corpo.success) return res.code(400).send({ erro: 'Dados inválidos.' });
    const desconhecida = Object.keys(corpo.data.itens).find((c) => !chaveValida(c));
    if (desconhecida) return res.code(400).send({ erro: 'Permissão desconhecida.' });
    await carregarInterruptores(app.db);
    const antes = estadoAtual();
    const mudou = Object.entries(corpo.data.itens).filter(([c, v]) => antes.get(c) !== v);
    const u = req.usuario!;
    for (const [c, v] of mudou) {
      if (v === padraoDe(c)) await app.db.execute(sql`DELETE FROM permissoes_gerente WHERE chave = ${c}`);
      else await app.db.execute(sql`
        INSERT INTO permissoes_gerente (chave, ligado, atualizado_por) VALUES (${c}, ${v}, ${u.id})
        ON CONFLICT (chave) DO UPDATE SET ligado = EXCLUDED.ligado, atualizado_em = NOW(), atualizado_por = EXCLUDED.atualizado_por`);
      await registrar(app.db, {
        tipo: 'EQUIPE', acao: `Permissão do Gerente Geral: ${rotulo(v)}`, alvo: nomeDe(c),
        detalhes: { antes: rotulo(antes.get(c)!), depois: rotulo(v) }, usuario: u, ip: req.ip,
      }, app.log);
    }
    await carregarInterruptores(app.db); // vale já na próxima ação de quem está logado
    return { ...tela(), alterados: mudou.length };
  });

  app.post('/api/permissoes-gerente/restaurar', soAdmin, async (req) => {
    await carregarInterruptores(app.db);
    const antes = estadoAtual();
    await app.db.execute(sql`DELETE FROM permissoes_gerente`);
    await carregarInterruptores(app.db);
    const u = req.usuario!;
    for (const i of INTERRUPTORES) {
      if (antes.get(i.chave) === i.padrao) continue;
      await registrar(app.db, {
        tipo: 'EQUIPE', acao: `Permissão do Gerente Geral: restaurou o padrão (${rotulo(i.padrao)})`, alvo: i.nome,
        detalhes: { antes: rotulo(antes.get(i.chave)!), depois: rotulo(i.padrao) }, usuario: u, ip: req.ip,
      }, app.log);
    }
    return tela();
  });
}

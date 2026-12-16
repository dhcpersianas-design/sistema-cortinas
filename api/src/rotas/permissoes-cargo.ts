import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import {
  GRUPOS_CARGO, carregarPermissoesCargo, chaveValidaDe, ehCargoConfiguravel, estadoDoCargo, interruptoresDe, padraoDe, type CargoConfiguravel,
} from '../auth/permissoes-cargo.js';
import { NOMES_PERFIL } from '../auth/permissoes.js';
import { registrar } from '../auditoria/servico.js';

/**
 * Permissões por cargo (Gabriel, 16/12/2026): o Presidente liga e desliga o que o Atendente - Nível 1 pode fazer, sem código.
 * É da EMPRESA em uso (loja do login): mudar numa empresa não muda em nenhuma outra. Só o Presidente (`usuarios.gerenciar`)
 * e cada mudança vai para o log (antes e depois).
 */
export async function rotasPermissoesCargo(app: FastifyInstance) {
  const soAdmin = { preHandler: exigir('usuarios.gerenciar') };
  const rotulo = (b: boolean) => (b ? 'ligado' : 'desligado');

  function tela(lojaId: string, cargo: CargoConfiguravel) {
    const atual = estadoDoCargo(lojaId, cargo);
    const todos = interruptoresDe(cargo);
    return {
      cargo, nome: NOMES_PERFIL[cargo],
      grupos: GRUPOS_CARGO.map((g) => ({
        id: g.id, nome: g.nome,
        itens: todos.filter((i) => i.grupo === g.id).map((i) => ({ chave: i.chave, nome: i.nome, ajuda: i.ajuda, padrao: i.padrao, ligado: atual.get(i.chave) ?? i.padrao })),
      })).filter((g) => g.itens.length),
    };
  }
  const cargoDe = (v: unknown) => (typeof v === 'string' && ehCargoConfiguravel(v.toUpperCase()) ? (v.toUpperCase() as CargoConfiguravel) : null);

  app.get<{ Params: { cargo: string } }>('/api/permissoes-cargo/:cargo', soAdmin, async (req, res) => {
    const cargo = cargoDe(req.params.cargo);
    if (!cargo) return res.code(404).send({ erro: 'Cargo não encontrado.' });
    await carregarPermissoesCargo(app.db);
    return tela(req.usuario!.lojaId, cargo);
  });

  // Salva só as chaves enviadas ({ chave: true|false }). Só grava no banco o que difere do padrão.
  app.put<{ Params: { cargo: string } }>('/api/permissoes-cargo/:cargo', soAdmin, async (req, res) => {
    const cargo = cargoDe(req.params.cargo);
    if (!cargo) return res.code(404).send({ erro: 'Cargo não encontrado.' });
    const corpo = z.object({ itens: z.record(z.string(), z.boolean()) }).safeParse(req.body);
    if (!corpo.success) return res.code(400).send({ erro: 'Dados inválidos.' });
    if (Object.keys(corpo.data.itens).some((c) => !chaveValidaDe(cargo, c))) return res.code(400).send({ erro: 'Permissão desconhecida.' });
    const u = req.usuario!;
    await carregarPermissoesCargo(app.db);
    const antes = estadoDoCargo(u.lojaId, cargo);
    const mudou = Object.entries(corpo.data.itens).filter(([c, v]) => antes.get(c) !== v);
    for (const [c, v] of mudou) {
      if (v === padraoDe(cargo, c)) await app.db.execute(sql`DELETE FROM permissoes_cargo WHERE loja_id = ${u.lojaId} AND perfil = ${cargo} AND chave = ${c}`);
      else await app.db.execute(sql`
        INSERT INTO permissoes_cargo (loja_id, perfil, chave, ligado, atualizado_por) VALUES (${u.lojaId}, ${cargo}, ${c}, ${v}, ${u.id})
        ON CONFLICT (loja_id, perfil, chave) DO UPDATE SET ligado = EXCLUDED.ligado, atualizado_em = NOW(), atualizado_por = EXCLUDED.atualizado_por`);
      await registrar(app.db, {
        tipo: 'EQUIPE', acao: `Permissão do ${NOMES_PERFIL[cargo]}: ${rotulo(v)}`, alvo: interruptoresDe(cargo).find((i) => i.chave === c)!.nome,
        detalhes: { antes: rotulo(antes.get(c)!), depois: rotulo(v) }, usuario: u, ip: req.ip,
      }, app.log);
    }
    await carregarPermissoesCargo(app.db); // vale já na próxima ação de quem está logado
    return { ...tela(u.lojaId, cargo), alterados: mudou.length };
  });

  app.post<{ Params: { cargo: string } }>('/api/permissoes-cargo/:cargo/restaurar', soAdmin, async (req, res) => {
    const cargo = cargoDe(req.params.cargo);
    if (!cargo) return res.code(404).send({ erro: 'Cargo não encontrado.' });
    const u = req.usuario!;
    await carregarPermissoesCargo(app.db);
    const antes = estadoDoCargo(u.lojaId, cargo);
    await app.db.execute(sql`DELETE FROM permissoes_cargo WHERE loja_id = ${u.lojaId} AND perfil = ${cargo}`);
    await carregarPermissoesCargo(app.db);
    for (const i of interruptoresDe(cargo)) {
      if (antes.get(i.chave) === i.padrao) continue;
      await registrar(app.db, {
        tipo: 'EQUIPE', acao: `Permissão do ${NOMES_PERFIL[cargo]}: restaurou o padrão (${rotulo(i.padrao)})`, alvo: i.nome,
        detalhes: { antes: rotulo(antes.get(i.chave)!), depois: rotulo(i.padrao) }, usuario: u, ip: req.ip,
      }, app.log);
    }
    return tela(u.lojaId, cargo);
  });
}

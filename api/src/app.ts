import { pluginAuditoria } from './auditoria/plugin.js';
import { rotasLogs } from './rotas/logs.js';
import { rotasChat } from './rotas/chat.js';
import { rotasSocial } from './rotas/social.js';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { ErroEntrada } from '@sistema/motor-calculo';
import type { Config } from './config.js';
import { conectar, type Banco } from './db/conexao.js';
// import { rotasPermissoesGerente } from './rotas/permissoes-gerente.js';
import { rotasPermissoesCargo } from './rotas/permissoes-cargo.js';
// Manual do robô removido do sistema (Gabriel, 09/12/2026): rota desativada, arquivo mantido.
// import { rotasManualRobo } from './rotas/manual-robo.js';
import { rotasManualSistema } from './rotas/manual-sistema.js';
import { pluginAutenticacao } from './auth/plugin.js';
import { rotasAuth } from './rotas/auth.js';
import { rotasUsuarios } from './rotas/usuarios.js';
import { rotasRecuperarSenha } from './rotas/recuperar-senha.js';
import { rotasCatalogo } from './rotas/catalogo.js';
import { rotasModelosCortina } from './rotas/modelos-cortina.js';
import { rotasModelosPersiana } from './rotas/modelos-persiana.js';
import { rotasModelosRoboTela } from './rotas/modelos-robo.js';
import { rotasCalculo } from './rotas/calculo.js';
import { rotasClientes } from './rotas/clientes.js';
import { rotasFornecedores } from './rotas/fornecedores.js';
import { rotasOrcamentos } from './rotas/orcamentos.js';
import { rotasBackups } from './rotas/backups.js';
import { rotasPedidos } from './rotas/pedidos.js';
import { rotasNotasFiscais } from './rotas/notas-fiscais.js';
import { rotasFinanceiro } from './rotas/financeiro.js';
import { rotasRelatorios } from './rotas/relatorios.js';
import { rotasMedicoes } from './rotas/medicoes.js';
import { rotasReunioes } from './rotas/reunioes.js';
import { rotasPush } from './rotas/push.js';
import { rotasLogistica } from './rotas/logistica.js';
import { rotasPreferencias } from './rotas/preferencias.js';
import { rotasAtalhos } from './rotas/atalhos.js';
import { rotasMensagensRapidas } from './rotas/mensagens-rapidas.js';
import { rotasServicosTerceirizados } from './rotas/servicos-terceirizados.js';
import { rotasTabelaInstalacaoTerceirizada } from './rotas/tabela-instalacao-terceirizada.js';
import { rotasConfigPdf } from './rotas/config-pdf.js';
import { pluginApiExterna } from './api-externa/plugin.js';
import { rotasApiV1 } from './rotas/api-v1.js';
import { rotasEstoque } from './rotas/estoque.js';
import { rotasWhatsapp } from './rotas/whatsapp.js';
import { rotasWhatsappLinks } from './rotas/whatsapp-links.js';
import { rotasApiTokens } from './rotas/api-tokens.js';
import { rotasEmpresas } from './rotas/empresas.js';
import { rotasAppIcone } from './rotas/app-icone.js';
import { rotasIntegracao } from './rotas/integracao.js';

declare module 'fastify' {
  interface FastifyInstance {
    db: Banco;
    config: Config;
  }
}

export async function criarApp(config: Config, opcoes: { log?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: opcoes.log ?? true, trustProxy: true });
  const { pool, db } = conectar(config.databaseUrl);
  app.decorate('db', db);
  app.decorate('config', config);
  app.addHook('onClose', async () => { await pool.end(); });

  app.setErrorHandler((erro, _req, res) => {
    if (erro instanceof ErroEntrada) return res.code(400).send({ erro: erro.message });
    const status = (erro as { statusCode?: number }).statusCode;
    if (status === 429) return res.code(429).send({ erro: 'Muitas tentativas. Aguarde um minuto e tente de novo.' });
    if (status && status < 500) return res.code(status).send({ erro: (erro as Error).message });
    app.log.error(erro);
    return res.code(500).send({ erro: 'Erro interno.' });
  });

  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  await app.register(pluginAutenticacao);
  await app.register(pluginApiExterna);
  await app.register(pluginAuditoria);

  app.get('/api/saude', async () => {
    await pool.query('SELECT 1');
    return { ok: true };
  });
  await app.register(rotasAuth);
  await app.register(rotasUsuarios);
  await app.register(rotasRecuperarSenha);
  await app.register(rotasEmpresas);
  await app.register(rotasAppIcone);
  await app.register(rotasCatalogo);
  await app.register(rotasModelosCortina);
  await app.register(rotasModelosPersiana);
  await app.register(rotasModelosRoboTela);
  await app.register(rotasCalculo);
  await app.register(rotasClientes);
  await app.register(rotasFornecedores);
  await app.register(rotasOrcamentos);
  await app.register(rotasPedidos);
  await app.register(rotasNotasFiscais);
  await app.register(rotasMedicoes);
  await app.register(rotasReunioes);
  await app.register(rotasPush);
  await app.register(rotasLogistica);
  await app.register(rotasPreferencias);
  await app.register(rotasAtalhos);
  await app.register(rotasMensagensRapidas);
  await app.register(rotasServicosTerceirizados);
  await app.register(rotasTabelaInstalacaoTerceirizada);
  await app.register(rotasConfigPdf);
  await app.register(rotasFinanceiro);
  await app.register(rotasRelatorios);
  await app.register(rotasBackups);
  await app.register(rotasLogs);
  // Tela 'Permissões do Gerente Geral' desativada (Gerente Geral aposentado, 09/12/2026); código mantido em rotas/permissoes-gerente.ts.
  // await app.register(rotasPermissoesGerente);
  // await app.register(rotasManualRobo);
  await app.register(rotasPermissoesCargo);
  await app.register(rotasManualSistema);
  await app.register(rotasChat);
  await app.register(rotasSocial);
  // Vendedor do WhatsApp (n8n + Chatwoot + Groq): token Bearer próprio, fora do cookie de sessão.
  await app.register(rotasIntegracao);
  // API da Gabrielly (/api/v1): Bearer próprio, mesmas regras da tela.
  await app.register(rotasApiV1);
  await app.register(rotasApiTokens);
  await app.register(rotasEstoque);
  await app.register(rotasWhatsapp);
  await app.register(rotasWhatsappLinks);
  return app;
}

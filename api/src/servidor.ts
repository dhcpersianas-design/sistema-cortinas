import { criarApp } from './app.js';
import { lerConfig } from './config.js';
import { agendarBackupDiario } from './backup.js';
import { agendarLimpezaOrcamentos } from './orcamentos/exclusao.js';
import { agendarLimpezaAuditoria } from './auditoria/servico.js';
import { agendarAlertasVencimento } from './financeiro/alertas.js';
import { agendarLembretesAgenda } from './push/servico.js';
import { agendarFilaLogistica } from './logistica/servico.js';
import { agendarRobo } from './whatsapp/robo/robo.js';
import { agendarReenvioPropostasRobo } from './whatsapp/robo/proposta.js';
import { agendarConferenciaLinks } from './whatsapp/links/conferir.js';
import { semearLogoOriginal } from './empresas/identidade.js';

const config = lerConfig();
const app = await criarApp(config);
await semearLogoOriginal(app.db).catch((e) => app.log.error(e));
await app.listen({ port: config.porta, host: '0.0.0.0' });
if (config.pastaBackups) {
  agendarBackupDiario({
    databaseUrl: config.databaseUrl, pasta: config.pastaBackups,
    manter: config.backupsManter ?? 14, hora: config.backupHora ?? 3,
    log: { info: (m) => app.log.info(m), error: (m) => app.log.error(m) },
  });
}
// Orçamentos parados há 6 meses (sem pedido) saem sozinhos (Gabriel, 30/11/2026).
agendarLimpezaOrcamentos({
  db: app.db, meses: config.excluirOrcamentosAposMeses ?? 6,
  log: { info: (m) => app.log.info(m), error: (m) => app.log.error(m) },
});
// Log de auditoria: guarda 30 dias e apaga sozinho o que passar disso.
agendarLimpezaAuditoria({ db: app.db, log: { info: (m) => app.log.info(m), error: (m) => app.log.error(m) } });
// Alertas de contas a pagar (D-2 e vencida) no chat do Sistema, a cada hora (Gabriel, 16/12/2026).
agendarAlertasVencimento({ db: app.db, log: { info: (m) => app.log.info(m), error: (m) => app.log.error(m) } });
// Lembretes da Agenda no celular (véspera às 18h e 1 hora antes), a cada minuto (Gabriel, 16/12/2026).
agendarLembretesAgenda({ db: app.db, log: { info: (m) => app.log.info(m), error: (m) => app.log.error(m) } });
agendarFilaLogistica({ db: app.db, log: { info: (m) => app.log.info(m), error: (m) => app.log.error(m) } });
// Robô de atendimento do WhatsApp (Claude): só liga com WHATSAPP_TOKEN e ANTHROPIC_API_KEY; começa com a pausa geral LIGADA e no modo TESTE.
if (config.whatsapp) agendarRobo({ db: app.db, cfg: config.whatsapp, log: { info: (m) => app.log.info(m), error: (m) => app.log.error(m) } });
// Propostas do robô em erro: retentativa crescente (1, 5, 15 e depois 60 minutos) a cada minuto (Gabriel, 19/12/2026).
if (config.whatsapp) agendarReenvioPropostasRobo({ db: app.db, cfg: config.whatsapp, log: { info: (m) => app.log.info(m), error: (m) => app.log.error(m) } });
// Conferência diária dos links do site que o robô envia (página, prévia e imagem), uma vez por dia a partir das 6h; link ruim 2 vezes seguidas sai de circulação e avisa (Gabriel, 19/12/2026).
agendarConferenciaLinks({ db: app.db, log: { info: (m) => app.log.info(m), error: (m) => app.log.error(m) } });

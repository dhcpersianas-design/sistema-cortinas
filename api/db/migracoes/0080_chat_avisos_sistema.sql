-- Chat interno: avisos do sistema, etiqueta de setor e ícone por canal (Gabriel, 16/12/2026).
-- Mensagem do sistema: autor_id nulo-UUID (00000000-...), autor_nome 'Sistema', autor_perfil 'SISTEMA'; etiqueta = setor (FINANCEIRO...).
ALTER TABLE chat_mensagens ADD COLUMN etiqueta VARCHAR(30);

-- Ícone escolhido pelo Presidente para cada canal, por empresa. Sem linha = ícone padrão do tipo (api/src/chat/canais.ts).
CREATE TABLE chat_canais_icone (
  loja_id UUID NOT NULL,
  canal   VARCHAR(30) NOT NULL,
  icone   VARCHAR(30) NOT NULL,
  PRIMARY KEY (loja_id, canal)
);

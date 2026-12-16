-- 0085 - Novo cargo "Atendente - Nível 1" (Gabriel, 16/12/2026), abaixo do Funcionário. SÓ ADITIVA: não altera nem apaga nenhum dado.
-- 1) Valor novo no tipo de cargo. 2) Permissões do cargo por empresa: só as escolhas DIFERENTES do padrão.
-- Reversão (se preciso): DROP TABLE permissoes_cargo; (o valor ATENDENTE do enum fica sem uso e é inofensivo).
ALTER TYPE perfil_usuario_enum ADD VALUE IF NOT EXISTS 'ATENDENTE';

CREATE TABLE IF NOT EXISTS permissoes_cargo (
  loja_id        uuid NOT NULL REFERENCES lojas(id) ON DELETE CASCADE,
  perfil         varchar(30) NOT NULL,
  chave          varchar(40) NOT NULL,
  ligado         boolean NOT NULL,
  atualizado_em  timestamptz NOT NULL DEFAULT NOW(),
  atualizado_por uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  PRIMARY KEY (loja_id, perfil, chave)
);

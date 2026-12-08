-- 0052 - Equipe: login automático (nome@), cargo, exclusão lógica, presença online e log de acessos de 14 dias (Gabriel, 08/12/2026).
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS login VARCHAR(80);
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS cargo VARCHAR(80);
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS excluido_em TIMESTAMPTZ;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS ultimo_acesso_em TIMESTAMPTZ;

-- Login dos usuários que já existem: nome sem acento, minúsculo, só letras e números, + "@" (repetido vira nome2@).
WITH base AS (
  SELECT id, COALESCE(NULLIF(lower(regexp_replace(unaccent(nome), '[^a-zA-Z0-9]', '', 'g')), ''), 'usuario') AS b, criado_em FROM usuarios WHERE login IS NULL
), num AS (
  SELECT id, b, row_number() OVER (PARTITION BY b ORDER BY criado_em, id) AS n FROM base
)
UPDATE usuarios u SET login = num.b || CASE WHEN num.n > 1 THEN num.n::text ELSE '' END || '@' FROM num WHERE u.id = num.id;

CREATE UNIQUE INDEX IF NOT EXISTS usuarios_login_unico ON usuarios (login) WHERE login IS NOT NULL;

-- Log de acessos (entradas no sistema). Guardado 14 dias; o que passar disso é apagado sozinho.
CREATE TABLE IF NOT EXISTS acessos_log (
  id BIGSERIAL PRIMARY KEY,
  usuario_id UUID NOT NULL,
  nome VARCHAR(120) NOT NULL,
  login VARCHAR(150),
  loja_id UUID NOT NULL,
  em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ip VARCHAR(64),
  user_agent VARCHAR(300)
);
CREATE INDEX IF NOT EXISTS acessos_log_em ON acessos_log (em DESC);

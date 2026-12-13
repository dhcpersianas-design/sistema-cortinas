-- 0071 - Separação de logins por empresa (Gabriel, 13/12/2026).
-- Cada empresa passa a ter o seu próprio Administrador, com login que só enxerga a empresa dele:
--   matildevizare@  -> empresa VIZARE PERSIANAS;   joaoslim@  -> empresa Slim, que passa a se chamar C.G.A PERSIANAS (Gabriel, 13/12/2026).
-- Senha inicial @123 (troca obrigatória no primeiro acesso). Só cria se a empresa existir (nome contém "vizare" / "slim")
-- e o login ainda não existir. Roda uma única vez; nada é apagado.
DO $$
DECLARE
  hash_padrao CONSTANT text := 'scrypt$32768$8$1$VrNx6MQTC9eqRAKyC2o4dA==$vunPdVvItC+/hAuaqRGyxsLiEofVhrDPB7q9ICMLHvNe9cr4LIeYkqK1mevuYppr0GZkj5G0Uypm7WW9FGIq8w==';
  conta record;
  loja uuid;
BEGIN
  FOR conta IN SELECT * FROM (VALUES
    ('matildevizare@', 'Matilde', '%vizare%'),
    ('joaoslim@',      'João',    '%slim%')
  ) AS t(login, nome, padrao_empresa) LOOP
    SELECT id INTO loja FROM lojas WHERE ativo AND (nome ILIKE conta.padrao_empresa OR (conta.login = 'joaoslim@' AND nome ILIKE '%c.g.a%')) ORDER BY criada_em LIMIT 1;
    IF loja IS NULL THEN
      RAISE NOTICE '0071: empresa para % nao encontrada; conta nao criada.', conta.login;
      CONTINUE;
    END IF;
    -- Vincula primeiro (pelo nome antigo) e só depois renomeia a empresa Slim.
    IF conta.login = 'joaoslim@' THEN UPDATE lojas SET nome = 'C.G.A PERSIANAS' WHERE id = loja AND nome <> 'C.G.A PERSIANAS'; END IF;
    IF EXISTS (SELECT 1 FROM usuarios WHERE login = conta.login) THEN CONTINUE; END IF;
    INSERT INTO usuarios (loja_id, nome, email, senha_hash, perfil, cargo, ativo, deve_trocar_senha, login, pode_ver_custos)
    VALUES (loja, conta.nome, replace(conta.login, '@', '') || '@interno.invalid', hash_padrao, 'ADMIN', 'Administrador', true, true, conta.login, true);
  END LOOP;
END
$$;

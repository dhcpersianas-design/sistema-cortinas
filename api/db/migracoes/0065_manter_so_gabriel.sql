-- 0065 - Manter só o Presidente gabriel@ (Gabriel, 09/12/2026).
-- Exclui TODAS as outras contas (ativas, inativas e de teste) e derruba as sessões delas.
-- Trava de segurança: se NÃO existir a conta de login exatamente "gabriel@", ativa, ADMIN e não excluída,
-- a migração não exclui ninguém. A comparação é exata (gabriellypazello@ nunca é confundida com gabriel@).
-- Roda uma única vez (registrada em migracoes_aplicadas); quem for cadastrado depois não é afetado.
DO $$
DECLARE
  presidente uuid;
  definitivas uuid[];
  alvo uuid;
BEGIN
  SELECT id INTO presidente FROM usuarios
   WHERE login = 'gabriel@' AND perfil = 'ADMIN' AND ativo AND excluido_em IS NULL
   LIMIT 1;
  IF presidente IS NULL THEN
    RAISE NOTICE '0065: conta ADMIN gabriel@ ativa nao encontrada; nenhuma conta foi excluida.';
    RETURN;
  END IF;

  -- gabriellypazello@ (login exato) terá exclusão DEFINITIVA, se o banco permitir (abaixo).
  SELECT COALESCE(array_agg(id), '{}') INTO definitivas FROM usuarios
   WHERE login = 'gabriellypazello@' AND id <> presidente;

  -- "Resetar": derruba as sessões de todos que não são o Presidente.
  DELETE FROM sessoes WHERE usuario_id <> presidente;

  -- Exclusão lógica: histórico de orçamentos, pedidos, logs e chat continua com o nome.
  UPDATE usuarios SET
    ativo = false,
    excluido_em = COALESCE(excluido_em, NOW()),
    login = NULL,
    ultimo_acesso_em = NULL,
    deve_trocar_senha = true,
    senha_hash = 'excluido:' || md5(random()::text || id::text),  -- hash inválido: ninguém consegue entrar
    email = 'excluido-' || id::text || '@removido.invalid'
  WHERE id <> presidente;

  -- Exclusão definitiva: tenta apagar a linha. Se houver orçamento, pedido ou outro vínculo, o banco recusa,
  -- o bloco desfaz só esta tentativa e a conta fica com a exclusão lógica acima (nada do histórico se perde).
  FOREACH alvo IN ARRAY definitivas LOOP
    BEGIN
      DELETE FROM chat_leituras WHERE usuario_id = alvo;
      DELETE FROM chat_preferencias WHERE usuario_id = alvo;
      DELETE FROM usuario_fotos WHERE usuario_id = alvo;
      DELETE FROM usuarios WHERE id = alvo;
    EXCEPTION WHEN foreign_key_violation THEN
      RAISE NOTICE '0065: % tem historico vinculado; ficou com exclusao logica.', alvo;
    END;
  END LOOP;
END $$;

-- Gabriel, 28/11/2026: no rolo, só "Sem barra estabilizadora" (e o bandô) continuam para o vendedor marcar.
-- O que a fábrica pede por medida ou por modelo entra sozinho no produto, com o custo, e o detalhe
-- do item avisa que foi incluído automaticamente:
--   - Comando de alívio: peça acima de 6 m² (só no manual)
--   - Mola de alívio:    peça acima de 8 m² (só no manual)
--   - Suporte intermediário: modelo de acionamento SPT
-- Vale para toda linha que tenha esses opcionais (rolo e Caixa Box). Opcionais sem gatilho de medida
-- (cascata, degradê, fita, monocomando...) continuam manuais.

CREATE OR REPLACE FUNCTION _opcional_automatico(a JSONB) RETURNS JSONB LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF a ? 'sugerir_area_acima' THEN
    RETURN (a - 'sugerir_area_acima')
      || jsonb_build_object('automatico', jsonb_build_object('area_acima', a->'sugerir_area_acima'))
      || jsonb_build_object('rotulo', btrim(regexp_replace(a->>'rotulo', '\s*\(recomendad[oa] acima de [^)]*\)', '', 'i')));
  END IF;
  IF a->>'codigo' = 'SUPORTE_INTERMEDIARIO' AND NOT a ? 'automatico' THEN
    RETURN (a - 'apenas_modelos')
      || '{"apenas_modelos": ["SPT"], "automatico": {"modelos": ["SPT"]}}'::jsonb
      || '{"rotulo": "Suporte intermediário"}'::jsonb;
  END IF;
  RETURN a;
END
$$;

UPDATE produtos p
   SET metadata_tecnica = jsonb_set(p.metadata_tecnica, '{adicionais}',
         (SELECT jsonb_agg(_opcional_automatico(x) ORDER BY n) FROM jsonb_array_elements(p.metadata_tecnica->'adicionais') WITH ORDINALITY AS t(x, n))),
       atualizado_em = NOW()
 WHERE jsonb_typeof(p.metadata_tecnica->'adicionais') = 'array'
   AND EXISTS (SELECT 1 FROM jsonb_array_elements(p.metadata_tecnica->'adicionais') x
                WHERE x ? 'sugerir_area_acima' OR (x->>'codigo' = 'SUPORTE_INTERMEDIARIO' AND NOT x ? 'automatico'));

DROP FUNCTION _opcional_automatico(JSONB);

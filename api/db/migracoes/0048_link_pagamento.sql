-- 0048 - Link de pagamento (InfinitePay), Gabriel 08/12/2026.
-- Tabela do link (todas as bandeiras) como um canal a mais ao lado da maquininha Visa/Master.
-- Débito não existe no link. Cartão e link caem INTEGRAIS em 1 dia útil (Gabriel, 08/12/2026), sem parcelar o repasse.
ALTER TABLE taxas_pagamento DROP CONSTRAINT IF EXISTS taxas_pagamento_bandeira_check;
ALTER TABLE taxas_pagamento ADD CONSTRAINT taxas_pagamento_bandeira_check CHECK (bandeira IN ('TODAS', 'VISA_MASTER', 'ELO_AMEX', 'LINK'));

INSERT INTO taxas_pagamento (loja_id, forma_pagamento, parcelas, taxa_mdr_pct, taxa_antecip_pct, dias_repasse, bandeira)
  SELECT l.id, x.forma::forma_pagamento_enum, x.parcelas, x.taxa, 0, 1, 'LINK'
    FROM lojas l
   CROSS JOIN (VALUES
      ('CREDITO_AVISTA', 1, 4.20),
      ('CREDITO_PARCELADO', 2, 6.09), ('CREDITO_PARCELADO', 3, 7.01), ('CREDITO_PARCELADO', 4, 7.91),
      ('CREDITO_PARCELADO', 5, 8.80), ('CREDITO_PARCELADO', 6, 9.67), ('CREDITO_PARCELADO', 7, 12.59),
      ('CREDITO_PARCELADO', 8, 13.42), ('CREDITO_PARCELADO', 9, 14.25), ('CREDITO_PARCELADO', 10, 15.06),
      ('CREDITO_PARCELADO', 11, 15.87), ('CREDITO_PARCELADO', 12, 16.66)
    ) AS x(forma, parcelas, taxa)
ON CONFLICT (loja_id, forma_pagamento, parcelas, bandeira) DO NOTHING;

UPDATE taxas_pagamento SET dias_repasse = 1 WHERE bandeira = 'VISA_MASTER';

-- Orçamento: o vendedor liga para o PDF oferecer também o pagamento por link.
ALTER TABLE orcamentos ADD COLUMN oferecer_link BOOLEAN NOT NULL DEFAULT FALSE;

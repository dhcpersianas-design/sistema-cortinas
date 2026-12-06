-- 0042 - Auditoria multiempresa: o WhatsApp do cliente era único no sistema inteiro; agora é único por empresa
-- (o mesmo cliente pode comprar das duas empresas, e uma empresa não descobre os clientes da outra).
ALTER TABLE clientes DROP CONSTRAINT IF EXISTS clientes_telefone_whatsapp_unico;
DROP INDEX IF EXISTS clientes_telefone_whatsapp_unico;
CREATE UNIQUE INDEX IF NOT EXISTS clientes_loja_telefone_whatsapp_key ON clientes (loja_id, telefone_whatsapp);

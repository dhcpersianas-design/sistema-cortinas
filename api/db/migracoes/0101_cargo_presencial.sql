-- 0101 - Novo cargo "Presencial" (Gabriel, 23/12/2026): vendedor que atende na casa do cliente com o tablet. SÓ ADITIVA: não altera nem apaga nenhum dado.
-- Reversão (se preciso): nada a desfazer; o valor PRESENCIAL do enum fica sem uso e é inofensivo (veja reversoes/0101_cargo_presencial_reverter.sql).
ALTER TYPE perfil_usuario_enum ADD VALUE IF NOT EXISTS 'PRESENCIAL';

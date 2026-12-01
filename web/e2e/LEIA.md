# Teste de interface do teclado

Abre o sistema num navegador de verdade (PC e iPhone) e confere busca, setas, Enter e Esc.

1. Suba o banco, a API e o site (`npm run dev:api` e `npm run dev:web`) e crie um ADMIN (`npm run admin:criar`).
2. `E2E_EMAIL=... E2E_SENHA=... node web/e2e/teclado.mjs [pasta-de-prints]` (precisa do `playwright` instalado).

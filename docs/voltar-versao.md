# Voltar para a versão 0.0.165 (ponto de retorno)

**Ponto de retorno:** commit `7bc7958` (merge do #196, versão 0.0.165), guardado no branch
`retorno-0.0.165`. Esse branch **não é usado no dia a dia: não mexer nele nem apagar.**
Fica de fora dele: #197 (zoom do mapa, 0.0.167) e tudo o que veio depois (atalhos, velocidade, visual novo...).

## Como voltar (no Easypanel, sem senha nem terminal)
1. Entre no Easypanel > projeto **cortinas** > serviço **sistema**.
2. Aba **Origem** (Source) > GitHub. Troque o campo **Branch** de `main` para `retorno-0.0.165` e salve.
3. Clique em **Implantar** (Deploy) e espere terminar (alguns minutos). O sistema volta para a 0.0.165.
4. Confira no sistema o número da versão (rodapé/menu) = 0.0.165.

**Dados:** nada é apagado. Tudo o que foi cadastrado depois da atualização continua lá. A 0.0.165 ignora
as colunas/tabelas novas do lote (elas ficam paradas no banco, sem atrapalhar). O que só existe no visual/função
novo (ex.: atalhos personalizados) fica guardado e volta a aparecer se você atualizar de novo.

**Não restaure backup** para voltar: isso apagaria o que foi feito depois da atualização. Só como último
recurso, se a 0.0.165 não subir de jeito nenhum.

## Como voltar a atualizar depois
Mesmo caminho: **Branch** de volta para `main` > Salvar > **Implantar**.

## Para quem mantém o código
- `node deploy/verificar-retorno.mjs` confere se as migrações novas (> 0099) só acrescentam coisas
  (sem DROP/RENAME/NOT NULL sem padrão). Rodar antes de mesclar o lote. Se alertar, avisar o Gabriel: voltar
  deixa de ser seguro.
- Testado (22/12/2026): banco da 0.0.165 + migração 0100 do #198 (coluna `lojas.atalhos_teclado`) aplicada;
  a 0.0.165 sobe (`migrar` não faz nada nem falha), faz login, cadastra cliente, lista orçamentos, e o dado
  gravado na coluna nova permanece.
- O migrador só olha a lista de arquivos aplicados, então migração "desconhecida" no banco não gera erro.

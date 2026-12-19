export { Decimal, d, ceilStep, dinheiro, ErroEntrada, ErroSkuNaoEncontrado, type Numerico } from './decimal.js';
export type * from './tipos.js';
export { PRODUTOS_SEED, criarCatalogo, catalogoSeed } from './catalogo-seed.js';
export {
  calcularCortina,
  precoTrilhoMotorizado,
  type FaixaTrilhoMotorizado,
  calcularTecidoML,
  calcularDeslizantesWave,
  calcularGarrasTrilho,
  calcularSuportesVarao,
  decomporBarras,
  type BarraTrilho,
  SKUS_CORTINA_PADRAO,
  FATOR_PADRAO,
  FATOR_FORRO_PADRAO,
  BARRA_PADRAO,
  BARRAS_CORTINA,
  ACABAMENTO_SUPERIOR,
  ACABAMENTO_FRANZIDO,
  acabamentoPrincipal,
  sobraParaBarra,
  conclusaoCorte,
  SOBRA_POR_EMENDA,
  margemTecido,
  margemForro,
  alturaMaximaNoRolo,
  type EntradaCortina,
  type CamadaTecido,
  type CamadaForro,
  type ModoCorte,
  type TipoConfeccao,
  deslizantesModelo,
  garrasModelo,
  parAcima,
  REGRAS_ACESSORIO,
  type AcessorioModelo,
  type AplicaAcessorio,
  type RegraAcessorio,
  type ModeloCortinaItem,
  TIPOS_BARRA,
  ehTipoBarra,
  ALERTA_VAO_INTEIRO,
  ROTULO_VAO_INTEIRO,
} from './cortina.js';
export {
  calcularPersiana,
  calcularAreaPersianaM2,
  medidaProducao,
  tuboRecomendado,
  SKUS_PERSIANA_PADRAO,
  FOLGAS_PADRAO,
  FOLGA_FORA_CAIXA_BOX,
  ehCaixaBox,
  type EntradaPersiana,
  type Medida,
  type ModoInstalacao,
  type Acionamento,
} from './persiana.js';
export {
  ROTULO_REGRA_EXTRA, ALTURAS_COMANDO, CORES_COMPONENTES, quantidadeExtra, entradaDoModeloPersiana,
  type ExtraPersiana, type RegraExtraPersiana, type ModeloPersiana,
} from './modelo-persiana.js';
export { resumirOrcamento, paraJSON, type ItemOrcamento, type ResumoOrcamento } from './orcamento.js';
export { lerPrecosBarraCSV, aplicarPrecosBarra, normalizarNumero, type LinhaPrecoBarra, type ResultadoPrecosBarra } from './precos-barra.js';
export { carregarCatalogo, CAMINHO_PRECOS_BARRA } from './carregar.js';
export { precoVendaSugerido, semaforoMargem, MARKUP_PADRAO_PCT, LIMITES_SEMAFORO_PADRAO, type CorSemaforo, type LimitesSemaforo } from './precificacao.js';
export {
  calcularItem, calcularServico, type EntradaServico, aplicarAjustes, descricaoComercial, atualizarDescricaoComercial, garantiaMesesProduto, garantiaDoItem, textoGarantia, sugerirControles,
  type GarantiaItem, type OpcaoControle, ratear, ratearDesconto, totalizarOrcamento, checarLiberacao, tetoDesconto, descontoValeNaForma, type TetoDesconto, opcoesParcelas, valorComRepasse, descontoPixAutomatico, descontoPixEfetivo, PIX_DESCONTO_PADRAO_PCT, PIX_DESCONTO_RENEGOCIACAO_PCT, PIX_DESCONTO_TETO_PCT, ehSkuInstalacao, baseDescontoPix, descontoPixFixo, type DescontoPixFixo, type RegraCartao, type OpcaoParcela,
  type EntradaItem, type Ajuste, type ComponenteItem, type ResultadoItem, type LinhaParaRateio,
  type CondicoesOrcamento, type ParametrosMargem, type TotaisOrcamento, type ChecagemLiberacao,
} from './configurador.js';
export { CONTROLE_PADRAO_SKU, ehItemMotorizado, opcoesDeControle, controlesDaCasa, distribuirControlesCasa, type ItemComControle } from './controles-casa.js';
export { modeloCortinaParaItem, entradaDoModeloCortina, type ModeloCortina, type AcessorioModeloCortina, type EscolhaModeloCortina } from './modelo-cortina.js';
export { regrasDoModelo, type RegraModelo, type ModeloEscolhido } from './regras.js';
export { MODELOS_CADASTRO, ALTERACAO_EM_MASSA, modeloCadastro, metadataDosCampos, nomeBaseTecido, nomeComLarguraRolo, type PerfilCadastro, type CampoTecnico, type ModeloCadastro } from './cadastro.js';
export { STATUS_DISPONIBILIDADE, ROTULO_DISPONIBILIDADE, alertasDisponibilidade, textoDisponibilidade, dataBr, type StatusDisponibilidade } from './disponibilidade.js';
export {
  ALERTAS_COR, ROTULO_ALERTA_COR, MAX_TEXTO_CORES, MAX_CORES, ALERTAS_COR_BLOQUEIAM, chaveCor, temSeparadorCores, lerListaCores, coresDoMetadata, coresDoProduto,
  sincronizarCores, acharCor, skusComEscolhaDeCor, corEscolhida, alertasCores, nomeCorDoItem, type AlertaCor, type CorProduto,
} from './cores.js';
export {
  MODELOS_ACIONAMENTO, adicionaisDoModelo, acionamentosDoModelo, avisosDoModelo, limitesDoModelo, adicionaisAplicados, textoAdicional, bandosDoModelo, rotuloBando, bandoIncluso, adicionalCompativel, adicionaisCompativeis, adicionalAutomatico, motivoAutomatico, linhaTemAlivioProprio, temGuiaLateral, temBando,
  type AdicionalModelo, type LimitesModelo, type TipoAdicional,
} from './linha-persiana.js';
export { INSTALACAO_PADRAO, aplicarRegraInstalacao, excecaoInstalacao, comExcecaoInstalacao, ehInstalacaoPeca, marcarInstalacaoPeca, precificarInstalacoes, INSTALACAO_TAXA_PECA, INSTALACAO_TAXA_PEQUENO, INSTALACAO_PECAS_PEQUENO, type RegraInstalacao, type ComponenteInstalacao } from './instalacao.js';
export {
  SITUACOES, NOME_ETAPA, etapaPedido, situacaoOrcamento, passaNoFiltro, ordenarPorImportancia,
  type Situacao, type EtapaPedido, type EntradaSituacao, type ResultadoSituacao, type FiltroSituacao,
} from './situacao.js';
export { partesSku, proximoDoPrefixo, sugerirSku, type PartesSku, type SugestaoSku } from './sku.js';

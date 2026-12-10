'use client';
import { Fragment, createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { classeSelect } from '@/components/cadastro/campos';
import { SeletorProduto, type OpcaoMenu } from '@/components/seletor-produto';
import { opcaoProduto, sufixoStatus } from '@/lib/opcao-produto';
import {
  ALERTA_VAO_INTEIRO, ALTURAS_COMANDO, BARRAS_CORTINA, ROTULO_VAO_INTEIRO, ehTipoBarra, BARRA_PADRAO, CORES_COMPONENTES, MODELOS_ACIONAMENTO, ROTULO_REGRA_EXTRA, acionamentosDoModelo, adicionaisCompativeis, bandosDoModelo, calcularItem, entradaDoModeloPersiana, regrasDoModelo, rotuloBando,
  temBando, temGuiaLateral, textoAdicional, textoDisponibilidade, type Catalogo, type EntradaItem,
} from '@sistema/motor-calculo/navegador';
import { SeletorCor, lerCores } from './seletor-cor';
import { modeloParaItem, type ExtraPersiana, type Item, type ModeloCortina, type ModeloPersiana, type ProdutoCatalogo } from '@/lib/orcamentos-offline';
import { coresDoProdutoTela } from '@/lib/cores-tela';
import { api } from '@/lib/cliente';
import { avisar } from '@/components/aviso-flutuante';

/**
 * Cadastro de um vão (item) do orçamento: cortina, persiana ou só serviço (sem produto).
 * Medidas em METROS ou CENTÍMETROS, sempre explícito (12.5), com conferência de
 * valores fora do normal (largura > 15 m ou altura > 10 m = provável erro de 100x).
 */

type Unidade = 'm' | 'cm';
const LIM = { largura: 15, altura: 10 };

function paraMetros(v: string, u: Unidade): string | null {
  const t = v.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const n = u === 'cm' ? Number(t) / 100 : Number(t);
  return n > 0 ? n.toFixed(u === 'cm' ? 2 : Math.min(4, (t.split('.')[1] ?? '').length || 2)) : null;
}
function inteiro(v: string, rotulo: string): number {
  if (v === '') return 0;
  if (!/^\d{1,2}$/.test(v)) throw new Error(`${rotulo}: use um número inteiro (0, 1, 2…).`);
  return Number(v);
}
const deMetros = (v: unknown, u: Unidade) => (v == null || v === '' ? '' : u === 'cm' ? String(Math.round(Number(v) * 100)) : String(v).replace('.', ','));

type Props = {
  produtos: ProdutoCatalogo[];
  /** Catálogo do motor: confere as regras do fabricante enquanto o vendedor digita. */
  catalogo?: Catalogo | null;
  /** Modelos prontos de cortina (Gabriel, 28/11/2026). */
  modelos?: ModeloCortina[];
  /** Modelos prontos de persiana (Gabriel, 01/12/2026). */
  modelosPersiana?: ModeloPersiana[];
  ambientes: string[];
  inicial?: Item;
  ambienteSugerido?: string;
  /** Já existe controle remoto em outra persiana motorizada deste ambiente? */
  temControleNoOrcamento: (ignorarId?: string) => boolean;
  onSalvar: (i: Item) => void;
  onCancelar: () => void;
  /** Administrador: no passo a passo, pode guardar a cortina/persiana montada à mão como modelo pronto. */
  podeSalvarModelo?: boolean;
  /** Modelo pronto criado a partir do item: a tela recarrega a lista de modelos. */
  onModeloSalvo?: () => void;
};

/** Último tipo incluído (cortina/persiana/serviço): o próximo item já abre nele (menos cliques). */
const CHAVE_ULTIMO_TIPO = 'orcamento.ultimoTipo';
/** "Ver tudo numa tela só" (modelo anterior ao passo a passo) fica lembrado neste aparelho. */
const CHAVE_CLASSICO = 'orcamento.formClassico';
function ultimoTipo(): 'CORTINA' | 'PERSIANA' | 'SERVICO' {
  try {
    const t = localStorage.getItem(CHAVE_ULTIMO_TIPO);
    return t === 'PERSIANA' || t === 'SERVICO' ? t : 'CORTINA';
  } catch { return 'CORTINA'; }
}

export function FormItem({ produtos, catalogo, modelos = [], modelosPersiana = [], ambientes, inicial, ambienteSugerido, temControleNoOrcamento, onSalvar, onCancelar, podeSalvarModelo, onModeloSalvo }: Props) {
  const e = (inicial?.entrada ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const [tipo, setTipo] = useState<'CORTINA' | 'PERSIANA' | 'SERVICO'>(() => inicial?.tipo ?? ultimoTipo());
  // Cortina motorizada = trilho motorizado Slim (sistema completo) no lugar do trilho comum.
  const [cortinaMotor, setCortinaMotor] = useState<boolean>(Boolean(e.trilhoMotorizado));
  const [servicos, setServicos] = useState<{ sku: string; quantidade: string; valor?: string }[]>(() =>
    inicial?.tipo === 'SERVICO' && Array.isArray(e.servicos)
      ? e.servicos.map((x: { sku: string; quantidade: unknown; valor?: unknown }) => ({ sku: x.sku, quantidade: String(x.quantidade).replace('.', ','), ...(x.valor != null ? { valor: String(x.valor).replace('.', ',') } : {}) }))
      : [{ sku: '', quantidade: '1' }]);
  const [confeccao, setConfeccao] = useState<string>(e.confeccao ?? 'WAVE');
  // Modelo pronto: tecidos, trilho, acessórios e mão de obra vêm do modelo. Item antigo de um modelo
  // que já foi excluído continua com a cópia guardada nele.
  const [modeloId, setModeloId] = useState<string>(inicial?.tipo !== 'CORTINA' ? '' : e.modelo?.id ?? (e.modelo ? 'COPIA' : ''));
  const modeloAtual: ModeloCortina | undefined = useMemo(() => {
    if (!modeloId) return undefined;
    const m = modelos.find((x) => x.id === modeloId);
    if (m) return m;
    if (!e.modelo) return undefined;
    return {
      id: modeloId, nome: e.modelo.nome, confeccao: e.confeccao, tecidoSku: e.tecido?.sku, tecidoFator: null,
      secundarioSku: e.forro?.sku ?? null, secundarioFator: null, trilhoSku: e.skus?.trilho, acessorios: e.modelo.acessorios ?? [],
      maoObraSku: e.modelo.maoObra ?? null, instalacaoSku: e.modelo.instalacao ?? null, ativo: true,
    } as ModeloCortina;
  }, [modeloId, modelos]); // eslint-disable-line react-hooks/exhaustive-deps
  const confeccaoAtual = modeloAtual?.confeccao ?? confeccao;
  // Modelo motorizado (Gabriel, 01/12/2026): o trilho do modelo é um trilho motorizado; a cortina já entra motorizada.
  const modeloMotorizado = Boolean(modeloAtual && produtos.find((p) => p.sku === modeloAtual.trilhoSku)?.metadata?.trilho_motorizado === true);
  useEffect(() => { if (modeloMotorizado) setCortinaMotor(true); }, [modeloMotorizado, modeloId]);
  // Modelo pronto de PERSIANA (Gabriel, 01/12/2026): escolhe o modelo, digita largura e altura, escolhe a cor e pronto.
  // Item antigo de um modelo já excluído continua com o que foi gravado nele.
  const [modeloPerId, setModeloPerId] = useState<string>(inicial?.tipo === 'PERSIANA' && e.modelo ? (e.modelo.id ?? 'COPIA') : '');
  const modeloPer = useMemo(() => modelosPersiana.find((m) => m.id === modeloPerId), [modeloPerId, modelosPersiana]);
  /** Valores iniciais dos campos da persiana: os do modelo recém-escolhido, ou os gravados no item. */
  const ep: Record<string, any> = useMemo(() => { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (modeloPer && e.modelo?.id !== modeloPer.id) {
      return { ...entradaDoModeloPersiana(modeloPer, { largura: '', altura: '' }), medida: { tipo: modeloPer.modoMedida === 'PRODUCAO' ? 'PRODUCAO' : 'VAO_BRUTO', modo: modeloPer.modoMedida }, deModelo: true };
    }
    return inicial?.tipo === 'PERSIANA' ? e : {};
  }, [modeloPer]); // eslint-disable-line react-hooks/exhaustive-deps
  const extrasModelo: ExtraPersiana[] = modeloPer ? modeloPer.extras : (inicial?.tipo === 'PERSIANA' && Array.isArray(e.extras) ? e.extras : []);
  const [numPecas, setNumPecas] = useState<number>(inicial?.tipo === 'PERSIANA' ? Number(e.numPecas ?? 1) || 1 : 1);
  function escolherModeloPersiana(id: string) {
    setModeloPerId(id);
    const m = modelosPersiana.find((x) => x.id === id);
    if (m) setEscolha((x) => ({ ...x, persiana: m.sku, acionamento: m.acionamento, modeloAcionamento: m.modeloAcionamento ?? '' }));
    // A medida é digitada no passo 1: o modelo só troca "a medida é" se o vendedor ainda não mexeu nela.
    if (m && !modoTocado) setModoMedida(m.modoMedida ?? 'PRODUCAO');
    setMudancas((n) => n + 1);
  }
  const [unidade, setUnidade] = useState<Unidade>('m');
  // ---- passo a passo (Gabriel, 01/12/2026): uma tela por passo; "Ver tudo numa tela" volta ao modelo anterior.
  const [classico, setClassico] = useState<boolean>(() => { try { return localStorage.getItem(CHAVE_CLASSICO) === '1'; } catch { return false; } });
  function trocarClassico(v: boolean) {
    setClassico(v);
    try { if (v) localStorage.setItem(CHAVE_CLASSICO, '1'); else localStorage.removeItem(CHAVE_CLASSICO); } catch { /* sem armazenamento: vale só agora */ }
  }
  const [passo, setPasso] = useState(1);
  const [visitado, setVisitado] = useState(1);
  const topoRef = useRef<HTMLDivElement>(null);
  const [ambiente, setAmbiente] = useState<string>(inicial?.ambiente ?? ambienteSugerido ?? '');
  const [modoMedida, setModoMedida] = useState<string>(inicial?.tipo === 'PERSIANA' && e.medida?.tipo === 'VAO_BRUTO' ? e.medida.modo : 'PRODUCAO');
  const [modoTocado, setModoTocado] = useState(false);
  const primeiro = (v: unknown) => (Array.isArray(v) ? v[0] : v);
  const larguraInicial = e.larguraTrilho ?? primeiro(e.medida?.largura);
  const alturaInicial = e.alturaPronta ?? primeiro(e.medida?.altura);
  const [salvarModelo, setSalvarModelo] = useState(false);
  const [tituloModelo, setTituloModelo] = useState('');
  // Tela cheia: a página de trás não rola junto (iPhone).
  useEffect(() => {
    if (classico) return;
    const antes = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = antes; };
  }, [classico]);
  useEffect(() => { setPasso((n) => Math.min(n, 1)); setVisitado(1); }, [tipo]);
  const [erro, setErro] = useState<string | null>(null);
  const [confirmar, setConfirmar] = useState<string | null>(null);
  // Modelo escolhido agora (para o quadro de regras). Os selects são livres; o form avisa quando mudam.
  const [escolha, setEscolha] = useState<Record<string, string>>(() => ({
    persiana: e.sku ?? '', tecido: e.tecido?.sku ?? '', forro: e.forro?.sku ?? '', trilho: e.skus?.trilho ?? '', acionamento: e.acionamento ?? 'MANUAL',
    trilhoMotorizado: e.trilhoMotorizado ?? '', modeloAcionamento: e.modeloAcionamento ?? '',
  }));
  const formRef = useRef<HTMLFormElement>(null);
  const [mudancas, setMudancas] = useState(0);
  function aoMudar(ev: React.FormEvent<HTMLFormElement>) {
    const t = ev.target as HTMLSelectElement;
    if (['persiana', 'tecido', 'forro', 'trilho', 'acionamento', 'trilhoMotorizado', 'trilhoMotorizadoForro', 'modeloAcionamento'].includes(t.name)) setEscolha((x) => ({ ...x, [t.name]: t.value }));
    setMudancas((n) => n + 1);
  }
  /** Escolha feita no menu de produtos (não dispara o onChange do form): mesmo efeito do select. */
  const aoEscolher = (nome: string) => (valor: string) => {
    if (nome in escolha) setEscolha((x) => ({ ...x, [nome]: valor }));
    setMudancas((n) => n + 1);
  };

  /** Serviço "a combinar" (taxa de retorno, andaime...): o vendedor digita o valor. */
  const aCombinar = (sku: string) => produtos.some((p) => p.sku === sku && p.metadata?.['valor_a_combinar'] === true);
  const porCategoria = useMemo(() => {
    // Pelo tipo da categoria (perfil); cache antigo sem perfil cai no nome da categoria.
    // Fora de linha some da lista, a não ser que já esteja escolhido neste item (aí aparece com o aviso).
    const atuais = new Set([e.sku, e.tecido?.sku, e.forro?.sku, ...Object.values(e.skus ?? {})].filter(Boolean) as string[]);
    const m = (perfil: string, re: RegExp) => produtos.filter((p) => (p.perfil ? p.perfil === perfil : re.test(p.categoria))
      && (p.disponibilidade !== 'FORA_DE_LINHA' || atuais.has(p.sku)));
    return {
      tecidos: m('TECIDO', /^tecido/i).filter((p) => !p.metadata?.eh_forro),
      forros: m('TECIDO', /^tecido/i).filter((p) => Boolean(p.metadata?.eh_forro)),
      trilhos: m('TRILHO', /^trilho/i),
      persianas: m('PERSIANA', /^persiana/i),
      // Tipo de barra não é mão de obra principal: fica no menu próprio, abaixo do tamanho da barra.
      maoObra: m('CONFECCAO', /^m[aã]o de obra/i).filter((p) => !ehTipoBarra(p)),
      tiposBarra: produtos.filter((p) => ehTipoBarra(p) && (p.disponibilidade !== 'FORA_DE_LINHA' || atuais.has(p.sku) || p.sku === e.tipoBarra))
        .sort((a, b) => Number(a.metadata?.ordem ?? 99) - Number(b.metadata?.ordem ?? 99) || a.nome.localeCompare(b.nome)),
      controles: produtos.filter((p) => Number(p.metadata?.canais) > 0).sort((a, b) => Number(a.metadata.canais) - Number(b.metadata.canais)),
      // Trilho motorizado: uma opção por modelo e cor (a 1ª faixa); o cálculo troca para o produto "ATÉ" a largura.
      trilhosMotorizados: produtos.filter((p) => p.metadata?.trilho_motorizado === true && (p.disponibilidade !== 'FORA_DE_LINHA' || atuais.has(p.sku))
        && (!Array.isArray(p.metadata?.faixas_skus) || p.metadata.faixas_skus[0]?.sku === p.sku || atuais.has(p.sku))),
      // Só serviço: produtos da categoria Serviços (instalação, confecção, visita...).
      servicos: produtos.filter((p) => /^servi[cç]os/i.test(p.categoria) || ['INSTALACAO', 'CONFECCAO'].includes(p.perfil ?? '')),
    };
  }, [produtos]);

  const obterProduto = (sku: string) => produtos.find((p) => p.sku === sku);
  /** Trilhos motorizados de um modelo (WAVE = botão, FRANZIDA = Stander), uma opção por modelo e cor. */
  const opcoesMotor = (modelo: 'WAVE' | 'FRANZIDA') => porCategoria.trilhosMotorizados.filter((p) => !p.metadata?.modelo || p.metadata.modelo === modelo)
    .map((p) => Array.isArray(p.metadata?.faixas_skus)
      ? { ...opcaoProduto(p, String(p.nome).replace(/ - ATÉ [\d,.]+ ?MT?/i, '')), detalhe: `Faixa escolhida pela largura${sufixoStatus(p)}` }
      : opcaoProduto(p));
  // Regras fixas que sempre aparecem: só a do tecido da cortina (largura do rolo e corte em tiras)
  // e produto escolhido que não está disponível. O resto só aparece quando a medida foge do padrão.
  const regrasFixas = useMemo(() => {
    const obter = (sku: string) => produtos.find((p) => p.sku === sku);
    // Sem escolha ainda: vale a primeira opção da lista (é a que aparece selecionada).
    const ou = (v: string | undefined, lista: ProdutoCatalogo[]) => v || lista[0]?.sku;
    if (tipo === 'SERVICO') return { tecido: [], disponibilidade: [] };
    const m = modeloAtual;
    const trilhoMot = cortinaMotor ? (escolha.trilhoMotorizado || (modeloMotorizado ? m?.trilhoSku : undefined) || porCategoria.trilhosMotorizados[0]?.sku) : undefined;
    const tecido = tipo === 'CORTINA'
      ? regrasDoModelo(m
        ? { tipo, confeccao: m.confeccao, tecido: m.tecidoSku, forro: m.secundarioSku ?? undefined, trilho: modeloMotorizado ? undefined : m.trilhoSku, trilhoMotorizado: trilhoMot }
        : { tipo, confeccao, tecido: ou(escolha.tecido, porCategoria.tecidos), forro: escolha.forro || undefined, trilho: ou(escolha.trilho, porCategoria.trilhos), trilhoMotorizado: trilhoMot }, obter)
        .filter((r) => r.titulo.startsWith('Largura do rolo'))
      : [];
    const disponibilidade = disponibilidadeEscolhida(tipo === 'PERSIANA'
      ? [ou(escolha.persiana, porCategoria.persianas)]
      : m ? [m.tecidoSku, m.secundarioSku ?? undefined, cortinaMotor ? trilhoMot : m.trilhoSku]
      : [ou(escolha.tecido, porCategoria.tecidos), escolha.forro, cortinaMotor ? trilhoMot : ou(escolha.trilho, porCategoria.trilhos)], obter);
    return { tecido, disponibilidade };
  }, [tipo, confeccao, escolha, produtos, porCategoria, cortinaMotor, modeloAtual, modeloMotorizado]);
  /** Persiana escolhida agora: opcionais e modelos de acionamento da linha dela. */
  const persianaAtual = useMemo(() => produtos.find((p) => p.sku === (escolha.persiana || porCategoria.persianas[0]?.sku)), [escolha.persiana, produtos, porCategoria]);
  const persianaMotorizada = escolha.acionamento === 'MOTORIZADO';
  // Tecido e trilho escolhidos agora (o menu começa no 1º da lista, igual a um select): mostram o seletor de cor.
  const tecidoSku = escolha.tecido || porCategoria.tecidos[0]?.sku || '';
  const trilhoSku = escolha.trilho || porCategoria.trilhos[0]?.sku || '';
  const opcoesBando = bandosDoModelo(persianaAtual, { motorizado: persianaMotorizada, obter: obterProduto });
  const opcionais = adicionaisCompativeis(persianaAtual, { motorizado: persianaMotorizada, modelo: escolha.modeloAcionamento || undefined });
  /** Cores do tecido cadastradas na persiana escolhida (com lista, a cor é obrigatória). */
  const coresPersiana = coresDoProdutoTela(persianaAtual);
  const mesmaPersiana = ep.sku === persianaAtual?.sku;

  /** Monta a entrada do item a partir do formulário. `medida` devolve null quando a medida ainda não foi digitada. */
  function lerEntrada(f: FormData, medida: (k: string, rotulo: string, lim: number) => string | null): Record<string, unknown> | null {
    const s = (k: string) => String(f.get(k) ?? '').trim();
    // Cor escolhida por produto (só entra quando o produto tem lista de cores).
    const comCores = (skus: (string | null | undefined)[]) => { const c = lerCores(f, skus); return c ? { cores: c } : {}; };
    if (tipo === 'CORTINA') {
      const larguraTrilho = medida('largura', 'Largura do trilho', LIM.largura);
      const alturaPronta = medida('altura', 'Altura pronta', LIM.altura);
      if (!larguraTrilho || !alturaPronta) return null;
      const m = modeloAtual;
      if (m) {
        // Modelo pronto: fator digitado vale mais que o do modelo; em branco, o do modelo ou o padrão da loja.
        const fator = s('fator') ? s('fator').replace(',', '.') : m.tecidoFator ?? undefined;
        const fatorSec = s('fatorForro') ? s('fatorForro').replace(',', '.') : m.secundarioFator ?? undefined;
        return {
          larguraTrilho, alturaPronta,
          numFolhas: Number(s('numFolhas')) as 1 | 2,
          barra: s('barra') || BARRA_PADRAO,
          ...(s('tipoBarra') ? { tipoBarra: s('tipoBarra') } : {}),
          confeccao: m.confeccao,
          tecido: { sku: m.tecidoSku, ...(fator ? { fator: String(fator) } : {}) },
          ...(m.secundarioSku ? { forro: { sku: m.secundarioSku, ...(fatorSec ? { fator: String(fatorSec) } : {}) } } : {}),
          ...(m.secundarioSku && f.get('secundarioMesmaBarra') === 'on' ? { secundarioMesmaBarra: true } : {}),
          skus: {
            ...(cortinaMotor ? {} : { trilho: m.trilhoSku }),
            ...(cortinaMotor && s('controle') ? { controle: s('controle') } : {}),
          },
          ...(cortinaMotor ? { trilhoMotorizado: s('trilhoMotorizado'), ...(m.secundarioSku && (m.trilhoSecundarioSku || s('trilhoMotorizadoForro')) ? { trilhoMotorizadoForro: s('trilhoMotorizadoForro') || m.trilhoSecundarioSku } : {}), qtdControles: s('controle') ? 1 : 0 } : {}),
          modelo: modeloId === 'COPIA' && e.modelo ? e.modelo : modeloParaItem(m),
          ...comCores([m.tecidoSku, m.secundarioSku, cortinaMotor ? undefined : m.trilhoSku]),
        };
      }
      const forro = s('forro');
      return {
        larguraTrilho, alturaPronta,
        numFolhas: Number(s('numFolhas')) as 1 | 2,
        barra: s('barra') || BARRA_PADRAO,
        ...(s('tipoBarra') ? { tipoBarra: s('tipoBarra') } : {}),
        confeccao: s('confeccao'),
        // Fator em branco = padrão do motor (wave 2,8; prega macho 3,0; franzido 2,5; forro 1,8).
        tecido: { sku: s('tecido'), ...(s('fator') ? { fator: s('fator').replace(',', '.') } : {}) },
        ...(forro ? { forro: { sku: forro, ...(s('fatorForro') ? { fator: s('fatorForro').replace(',', '.') } : {}) } } : {}),
        ...(forro && f.get('secundarioMesmaBarra') === 'on' ? { secundarioMesmaBarra: true } : {}),
        skus: {
          ...(cortinaMotor ? {} : { trilho: s('trilho') }),
          ...(s('maoObra') ? { maoObraTecido: s('maoObra') } : {}),
          ...(cortinaMotor && s('controle') ? { controle: s('controle') } : {}),
        },
        ...(cortinaMotor ? { trilhoMotorizado: s('trilhoMotorizado'), ...(forro ? { trilhoMotorizadoForro: s('trilhoMotorizadoForro') } : {}), qtdControles: s('controle') ? 1 : 0 } : {}),
        ...comCores([s('tecido'), forro, cortinaMotor ? undefined : s('trilho')]),
      };
    }
    const modo = s('modoMedida');
    const larg = medida('largura', 'Largura', LIM.largura);
    const alt = medida('altura', 'Altura', LIM.altura);
    if (!larg || !alt) return null;
    const motor = s('acionamento') === 'MOTORIZADO';
    const bando = f.get('possuiBando') === 'on';
    const recomendados = new Set(f.getAll('extraRecomendado').map(String));
    const extras = extrasModelo.filter((x) => !x.recomendado || recomendados.has(x.sku));
    const cor = s('corTecido');
    const modeloItem = modeloPer ? { id: modeloPer.id, nome: modeloPer.nome } : modeloPerId === 'COPIA' && e.modelo ? e.modelo : null;
    return {
      sku: s('persiana'),
      ...(numPecas > 1 ? { numPecas } : {}),
      ...(cor ? { cores: { [s('persiana')]: cor } } : {}),
      ...(s('alturaComandoM') && !motor ? { alturaComandoM: s('alturaComandoM') } : {}),
      ...(s('corComponentes') ? { corComponentes: s('corComponentes') } : {}),
      ...(extras.length ? { extras } : {}),
      ...(modeloItem ? { modelo: modeloItem } : {}),
      medida: modo === 'PRODUCAO' ? { tipo: 'PRODUCAO', largura: larg, altura: alt } : { tipo: 'VAO_BRUTO', modo, largura: larg, altura: alt },
      acionamento: s('acionamento'), ladoComando: s('ladoComando'), sentidoEnrolamento: s('sentidoEnrolamento'),
      possuiBando: bando, ...(bando && s('skuBando') ? { skuBando: s('skuBando') } : {}),
      possuiGuiaLateral: f.get('possuiGuiaLateral') === 'on',
      ...(s('modeloAcionamento') ? { modeloAcionamento: s('modeloAcionamento') } : {}),
      ...(f.getAll('adicional').length ? { adicionais: f.getAll('adicional').map(String) } : {}),
      ...(motor ? {
        qtdControles: s('controle') ? 1 : 0, qtdHubs: inteiro(s('qtdHubs'), 'Hub Wi-Fi'),
        ...(s('controle') ? { skus: { controle: s('controle') } } : {}),
      } : {}),
    };
  }

  // Conferência ao vivo: calcula o item com o que está digitado e mostra só o que foge do padrão do fabricante.
  const [previa, setPrevia] = useState<{ avisos: { critico: boolean; texto: string; pecas?: number }[]; conclusao?: string[]; vaoInteiro?: string } | null>(null);
  useEffect(() => {
    const form = formRef.current;
    if (!form || !catalogo || tipo === 'SERVICO') { setPrevia(null); return; }
    const f = new FormData(form);
    let entrada: Record<string, unknown> | null = null;
    try { entrada = lerEntrada(f, (k) => paraMetros(String(f.get(k) ?? '').trim(), unidade)); } catch { entrada = null; }
    if (!entrada) { setPrevia(null); return; }
    try {
      const r = calcularItem({ tipo, entrada } as unknown as EntradaItem, [], catalogo);
      const conclusao = (r.especificacaoTecnica as { conclusaoCorte?: string[] }).conclusaoCorte;
      // Vão Inteiro Por Junção não é problema: aparece num aviso azul próprio, fora do quadro "fora do padrão".
      const vao = r.alertas.find((a) => a.codigo === ALERTA_VAO_INTEIRO);
      setPrevia({ avisos: r.alertas.filter((a) => a.codigo !== 'BANDO_INCLUSO' && a.codigo !== ALERTA_VAO_INTEIRO).map((a) => ({ critico: a.severidade === 'CRITICO', texto: a.mensagem, pecas: a.pecasSugeridas })), conclusao, vaoInteiro: vao?.mensagem });
    } catch (err) {
      setPrevia({ avisos: [{ critico: true, texto: (err as Error).message }] });
    }
  }, [mudancas, tipo, cortinaMotor, confeccao, unidade, escolha, catalogo, modeloAtual, modeloPerId, numPecas]); // eslint-disable-line react-hooks/exhaustive-deps

  function salvar(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    setErro(null);
    const f = new FormData(ev.currentTarget);
    const s = (k: string) => String(f.get(k) ?? '').trim();
    const ambiente = s('ambiente');
    if (!ambiente) { setErro('Informe o ambiente (ex.: Sala).'); if (!classico) setPasso(1); return; }
    if (!classico && salvarModelo && !inicial && !tituloModelo.trim()) { setErro('Salvar como modelo pronto: digite o título do modelo (ex.: WAVE LINHO).'); setPasso(2); return; }
    const medida = (k: string, rotulo: string, lim: number) => {
      const v = paraMetros(s(k), unidade);
      if (!v) throw new Error(`${rotulo}: informe um número em ${unidade === 'm' ? 'metros (ex.: 2,60)' : 'centímetros (ex.: 260)'}.`);
      if (Number(v) > lim && confirmar !== k) {
        setConfirmar(k);
        throw new Error(`${rotulo} de ${v.replace('.', ',')} m parece grande demais. Confira se não digitou em centímetros. Toque em ${classico ? 'salvar' : 'Incluir'} de novo para confirmar.`);
      }
      return v;
    };
    try {
      let entrada: Record<string, unknown>;
      if (tipo === 'SERVICO') {
        const linhas = servicos.filter((x) => x.sku);
        if (linhas.length === 0) throw new Error('Escolha pelo menos um serviço.');
        const vistos = new Set<string>();
        entrada = {
          servicos: linhas.map((x) => {
            if (vistos.has(x.sku)) throw new Error('O mesmo serviço aparece duas vezes: some as quantidades numa linha só.');
            vistos.add(x.sku);
            const q = x.quantidade.trim().replace(',', '.');
            if (!/^\d+(\.\d+)?$/.test(q) || Number(q) <= 0) throw new Error('Quantidade do serviço: use um número maior que zero.');
            if (!aCombinar(x.sku)) return { sku: x.sku, quantidade: q };
            const v = (x.valor ?? '').trim().replace(/^R\$\s*/, '').replace(/\./g, '').replace(',', '.');
            if (!/^\d+(\.\d{1,2})?$/.test(v) || Number(v) <= 0) throw new Error('Serviço a combinar: digite o valor (ex.: 150,00).');
            return { sku: x.sku, quantidade: q, valor: v };
          }),
          ...(s('descricaoServico') ? { descricao: s('descricaoServico') } : {}),
        };
      } else {
        entrada = lerEntrada(f, medida)!;
        if (tipo === 'PERSIANA' && coresPersiana.length > 0 && !s('corTecido')) throw new Error('Escolha a cor do tecido.');
        if (tipo === 'CORTINA' && cortinaMotor && !s('trilhoMotorizado')) throw new Error('Cadastre ou escolha o trilho motorizado.');
        if (tipo === 'CORTINA' && cortinaMotor && (modeloAtual ? modeloAtual.secundarioSku : s('forro')) && !s('trilhoMotorizadoForro') && !modeloAtual?.trilhoSecundarioSku) throw new Error('Com forro a cortina motorizada usa 2 trilhos: escolha também o trilho motorizado Stander do forro.');
      }
      const mudouEntrada = JSON.stringify(entrada) !== JSON.stringify(inicial?.entrada);
      try { localStorage.setItem(CHAVE_ULTIMO_TIPO, tipo); } catch { /* sem armazenamento: só não lembra */ }
      onSalvar({
        id: inicial?.id ?? crypto.randomUUID(),
        ambiente, tipo, entrada,
        // Mudou a medida/opção: a descrição volta a ser gerada; os ajustes manuais continuam.
        descricaoComercial: mudouEntrada ? '' : (s('descricaoComercial') || inicial?.descricaoComercial || ''),
        ajustes: inicial?.tipo === tipo ? inicial.ajustes : [],
      });
      if (!classico && salvarModelo && !inicial && tipo !== 'SERVICO') guardarComoModelo(entrada);
    } catch (err) {
      const msg = (err as Error).message;
      setErro(msg);
      // Passo a passo: volta para o passo onde está o campo com problema.
      if (!classico) {
        const alvo = /ambiente|largura|altura/i.test(msg) ? 1 : /servi[cç]o/i.test(msg) ? 2 : /cor do tecido/i.test(msg) ? 4 : /trilho motorizado/i.test(msg) ? 4 : null;
        if (alvo) setPasso(Math.min(alvo, tipo === 'SERVICO' ? 2 : 5));
      }
    }
  }

  /** "Salvar como modelo pronto" (Gabriel, 01/12/2026): guarda a montagem à mão no Catálogo, sem travar o item. */
  function guardarComoModelo(entrada: Record<string, any>) { // eslint-disable-line @typescript-eslint/no-explicit-any
    const nome = (sku?: string | null) => (sku ? obterProduto(sku)?.nome ?? sku : '');
    const titulo = tituloModelo.trim().toUpperCase();
    let caminho: string; let corpo: Record<string, unknown>;
    if (tipo === 'CORTINA') {
      const conf = CONFECCAO_MODELO[String(entrada.confeccao)] ?? 'Cortina';
      const forro = entrada.forro?.sku as string | undefined;
      caminho = '/api/catalogo/modelos-cortina';
      corpo = {
        nome: `Cortina ${conf} ${nome(entrada.tecido?.sku)}${forro ? ` + ${nome(forro)}` : ''}`.slice(0, 160), titulo, confeccao: entrada.confeccao,
        tecidoSku: entrada.tecido?.sku, tecidoFator: entrada.tecido?.fator ?? null,
        secundarioSku: forro ?? null, secundarioFator: entrada.forro?.fator ?? null,
        trilhoSku: entrada.trilhoMotorizado || entrada.skus?.trilho, trilhoSecundarioSku: entrada.trilhoMotorizadoForro ?? null,
        acessorios: [], maoObraSku: entrada.skus?.maoObraTecido ?? null, instalacaoSku: null,
      };
    } else {
      const med = entrada.medida as { tipo: string; modo?: string };
      caminho = '/api/catalogo/modelos-persiana';
      corpo = {
        nome: `${nome(entrada.sku)} ${entrada.acionamento === 'MOTORIZADO' ? 'motorizada' : 'manual'}`.slice(0, 160), titulo, sku: entrada.sku,
        acionamento: entrada.acionamento, modeloAcionamento: entrada.modeloAcionamento ?? null, ladoComando: entrada.ladoComando,
        sentidoEnrolamento: entrada.sentidoEnrolamento, alturaComandoM: entrada.alturaComandoM ?? null, corComponentes: entrada.corComponentes ?? null,
        modoMedida: med.tipo === 'PRODUCAO' ? 'PRODUCAO' : med.modo, possuiBando: Boolean(entrada.possuiBando), skuBando: entrada.skuBando ?? null,
        possuiGuiaLateral: Boolean(entrada.possuiGuiaLateral), adicionais: entrada.adicionais ?? [], extras: entrada.extras ?? [],
        controleSku: entrada.skus?.controle ?? null,
      };
    }
    api<{ aprovacao?: string }>(caminho, { method: 'POST', corpo })
      .then((r) => {
        avisar(r?.aprovacao === 'PENDENTE'
          ? `Modelo pronto "${titulo}" salvo. Aguardando aprovação do administrador: só poderá ser usado depois de aprovado.`
          : `Modelo pronto "${titulo}" salvo.${tipo === 'CORTINA' ? ' Complete os acessórios em Catálogo › Modelos de cortina.' : ''}`);
        onModeloSalvo?.();
      })
      .catch((err) => avisar(`O item foi incluído, mas o modelo pronto não foi salvo: ${(err as Error).message}`));
  }

  /** Resumo do item no último passo (lido do formulário). */
  function resumoDoItem(): [string, string][] {
    const form = formRef.current;
    if (!form) return [];
    const f = new FormData(form);
    const s = (k: string) => String(f.get(k) ?? '').trim();
    const nome = (sku: string) => obterProduto(sku)?.nome ?? sku;
    const med = (k: string) => { const v = paraMetros(s(k), unidade); return v ? `${v.replace('.', ',')} m` : '?'; };
    const l: [string, string][] = [['Ambiente', ambiente.trim() || '?'], ['Medidas', `${med('largura')} x ${med('altura')}`]];
    if (tipo === 'CORTINA') {
      if (modeloAtual) l.push(['Modelo', modeloAtual.titulo ? `${modeloAtual.titulo} · ${modeloAtual.nome}` : modeloAtual.nome]);
      else {
        l.push(['Tecido', `${nome(s('tecido'))} (${CONFECCAO_MODELO[s('confeccao')] ?? s('confeccao')})`]);
        if (s('forro')) l.push(['Forro', nome(s('forro'))]);
      }
      const tb = s('tipoBarra');
      l.push(['Barra', `${Math.round(Number(s('barra') || BARRA_PADRAO) * 100)} cm · ${tb ? nome(tb).replace(/^tipo de barra\s*/i, '') : 'Padrão'}`]);
      l.push(['Acionamento', cortinaMotor ? `Motorizada · ${nome(s('trilhoMotorizado'))}` : `Manual · ${nome(modeloAtual ? modeloAtual.trilhoSku : s('trilho'))}`]);
    } else {
      if (modeloPer) l.push(['Modelo', modeloPer.titulo ? `${modeloPer.titulo} · ${modeloPer.nome}` : modeloPer.nome]);
      l.push(['Persiana', `${nome(s('persiana'))}${s('corTecido') ? ` · ${s('corTecido')}` : ''}${numPecas > 1 ? ` · ${numPecas} peças` : ''}`]);
      l.push(['Acionamento', `${s('acionamento') === 'MOTORIZADO' ? 'Motorizado' : 'Manual'} · comando ${s('ladoComando') === 'ESQUERDO' ? 'esquerdo' : 'direito'}`]);
    }
    return l;
  }

  const medidaRotulo = unidade === 'm' ? 'm' : 'cm';
  // Cada canal aciona 1 peça. Padrão: o menor controle, só na primeira persiana motorizada do ambiente;
  // com várias, o configurador sugere um controle com canais para todas (botão no ambiente).
  const jaMotorizado = (inicial?.tipo === 'PERSIANA' && e.acionamento === 'MOTORIZADO') || (inicial?.tipo === 'CORTINA' && e.trilhoMotorizado);
  const controlePadrao = jaMotorizado && !ep.deModelo
    ? ((e.qtdControles ?? 1) > 0 ? (e.skus?.controle ?? 'MOT-002') : '')
    : (temControleNoOrcamento(inicial?.id) ? '' : (ep.deModelo && modeloPer?.controleSku ? modeloPer.controleSku : (porCategoria.controles[0]?.sku ?? '')));

  // ---------------------------------------------------------------- passo a passo (Gabriel, 01/12/2026, item 02)
  const etapas = tipo === 'SERVICO' ? ETAPAS_SERVICO : tipo === 'PERSIANA' ? ETAPAS_PERSIANA : ETAPAS_CORTINA;
  const ultima = etapas.length;
  const atual = Math.min(passo, ultima);
  const passos = !classico;
  /** Confere o passo antes de avançar (só o 1º tem campos obrigatórios: ambiente e medidas). */
  function validarPasso(n: number): string | null {
    if (n !== 1 || !formRef.current) return null;
    if (!ambiente.trim()) return 'Informe o ambiente (ex.: Sala).';
    if (tipo === 'SERVICO') return null;
    const f = new FormData(formRef.current);
    const campos: [string, string, number][] = [['largura', tipo === 'CORTINA' ? 'Largura do trilho' : 'Largura', LIM.largura], ['altura', tipo === 'CORTINA' ? 'Altura pronta' : 'Altura', LIM.altura]];
    for (const [k, rotulo, lim] of campos) {
      const v = paraMetros(String(f.get(k) ?? '').trim(), unidade);
      if (!v) return `${rotulo}: informe um número em ${unidade === 'm' ? 'metros (ex.: 2,60)' : 'centímetros (ex.: 260)'}.`;
      if (Number(v) > lim && confirmar !== k) {
        setConfirmar(k);
        return `${rotulo} de ${v.replace('.', ',')} m parece grande demais. Confira se não digitou em centímetros. Toque em Avançar de novo para confirmar.`;
      }
    }
    return null;
  }
  function irPara(n: number) {
    setErro(null);
    setPasso(n);
    setVisitado((v) => Math.max(v, n));
    topoRef.current?.scrollIntoView({ block: 'start' });
  }
  function avancar() {
    const e1 = validarPasso(atual);
    if (e1) { setErro(e1); return; }
    irPara(Math.min(ultima, atual + 1));
  }
  /** Enter num campo = Avançar (no último passo, Enter inclui o item). */
  function teclaEnter(ev: React.KeyboardEvent<HTMLFormElement>) {
    const t = ev.target as HTMLElement;
    if (ev.key !== 'Enter' || t.tagName !== 'INPUT') return;
    ev.preventDefault();
    if (atual >= ultima) formRef.current?.requestSubmit(); else avancar();
  }
  const avisosConferir = (previa?.avisos.length ?? 0) + regrasFixas.disponibilidade.length;
  const titulo = inicial ? 'Editar item' : 'Novo item';

  const conteudo = (
    <form ref={formRef} onSubmit={salvar} onChange={aoMudar} noValidate={passos} onKeyDown={passos ? teclaEnter : undefined}
      className={passos ? 'grid grid-cols-[minmax(0,1fr)] gap-4' : 'grid grid-cols-[minmax(0,1fr)] gap-4 rounded-lg border bg-muted/30 p-4 sm:grid-cols-2'}>
      {passos ? (
        <Passos etapas={etapas} atual={atual} visitado={inicial ? ultima : visitado} avisos={avisosConferir} onIr={irPara} />
      ) : (
        <p className="text-xs text-muted-foreground sm:col-span-2">
          Tela única (modelo anterior).{' '}
          <button type="button" className="underline" onClick={() => trocarClassico(false)}>Usar o passo a passo</button>
        </p>
      )}
      <CtxEtapa.Provider value={{ passos, atual }}>
      <Etapa n={1} titulo="Ambiente e tipo" tom="medida">
        {passos ? (
          <CampoAmbiente valor={ambiente} onValor={setAmbiente} ambientes={ambientes} />
        ) : (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ambiente">Ambiente</Label>
            <Input id="ambiente" name="ambiente" list="lista-ambientes" value={ambiente} onChange={(ev) => setAmbiente(ev.target.value)} placeholder="Sala, Quarto casal…" required />
            <datalist id="lista-ambientes">{ambientes.map((a) => <option key={a} value={a} />)}</datalist>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <Label>Tipo</Label>
          <div className="flex gap-2">
            {(['CORTINA', 'PERSIANA', 'SERVICO'] as const).map((t) => (
              <Button key={t} type="button" variant={tipo === t ? 'default' : 'outline'} className="flex-1" onClick={() => setTipo(t)}>
                {t === 'CORTINA' ? 'Cortina' : t === 'PERSIANA' ? 'Persiana' : 'Serviço'}
              </Button>
            ))}
          </div>
        </div>
      </Etapa>

      {tipo !== 'SERVICO' && (
        <Etapa n={1} titulo="Medidas" tom="medida">
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label>Medidas em</Label>
            <div className="flex gap-2">
              {(['m', 'cm'] as const).map((u) => (
                <Button key={u} type="button" size="sm" variant={unidade === u ? 'default' : 'outline'} onClick={() => setUnidade(u)}>
                  {u === 'm' ? 'Metros (2,60)' : 'Centímetros (260)'}
                </Button>
              ))}
            </div>
          </div>
          {tipo === 'PERSIANA' && (
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor="modoMedida">A medida é</Label>
              <select id="modoMedida" name="modoMedida" value={modoMedida} onChange={(ev) => { setModoMedida(ev.target.value); setModoTocado(true); }} className={classeSelect}>
                <option value="PRODUCAO">Medida final da persiana</option>
                <option value="DENTRO_VAO">Vão bruto, instalação dentro do vão</option>
                <option value="FORA_VAO">Vão bruto, instalação fora do vão</option>
                <option value="TETO">Vão bruto, instalação no teto</option>
              </select>
            </div>
          )}
          {/* Fora dos blocos do tipo e do modelo: trocar o tipo ou escolher o modelo não apaga a medida digitada. */}
          <CampoMedida nome="largura" rotulo={`${tipo === 'CORTINA' ? 'Largura do trilho' : 'Largura'} (${medidaRotulo})`} valor={deMetros(larguraInicial, unidade)} key={`l${unidade}`} />
          <CampoMedida nome="altura" rotulo={`${tipo === 'CORTINA' ? 'Altura pronta' : 'Altura'} (${medidaRotulo})`} valor={deMetros(alturaInicial, unidade)} key={`a${unidade}`}
            dica={tipo === 'CORTINA' ? 'Já descontado 1 a 2 cm do piso' : undefined} />
        </Etapa>
      )}

      {/* key por tipo: trocar cortina/persiana não reaproveita os campos do outro tipo */}
      <Fragment key={tipo}>
      {tipo === 'SERVICO' ? (
        <Etapa n={2} titulo="Serviços" tom="produto">
          <p className="text-sm text-muted-foreground sm:col-span-2">Só serviço, sem produto (ex.: instalar ou consertar a persiana que o cliente já tem).</p>
          {porCategoria.servicos.length === 0 && (
            <p role="alert" className="text-sm text-destructive sm:col-span-2">Nenhum serviço ativo no Catálogo. Cadastre em Catálogo › Serviços.</p>
          )}
          {servicos.map((linha, n) => (
            <div key={n} className="flex flex-wrap items-end gap-2 sm:col-span-2">
              <div className="flex min-w-48 flex-1 flex-col gap-1.5">
                <SeletorProduto id={`servico-${n}`} rotulo={`Serviço ${servicos.length > 1 ? n + 1 : ''}`.trim()} titulo="Serviços"
                  valor={linha.sku} vazio="Escolha…" opcoes={porCategoria.servicos.map((p) => opcaoProduto(p))}
                  onEscolher={(v) => setServicos((l) => l.map((x, i) => (i === n ? { ...x, sku: v } : x)))} />
              </div>
              {aCombinar(linha.sku) && (
                <div className="flex w-32 flex-col gap-1.5">
                  <Label htmlFor={`valor-servico-${n}`}>Valor (R$) *</Label>
                  <Input id={`valor-servico-${n}`} inputMode="decimal" value={linha.valor ?? ''} placeholder="a combinar"
                    onChange={(ev) => setServicos((l) => l.map((x, i) => (i === n ? { ...x, valor: ev.target.value } : x)))} />
                </div>
              )}
              <div className="flex w-24 flex-col gap-1.5">
                <Label htmlFor={`qtd-servico-${n}`}>Quantidade</Label>
                <Input id={`qtd-servico-${n}`} inputMode="decimal" value={linha.quantidade}
                  onChange={(ev) => setServicos((l) => l.map((x, i) => (i === n ? { ...x, quantidade: ev.target.value } : x)))} />
              </div>
              {servicos.length > 1 && (
                <Button type="button" variant="ghost" size="sm" onClick={() => setServicos((l) => l.filter((_, i) => i !== n))}>Tirar</Button>
              )}
            </div>
          ))}
          <div className="sm:col-span-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setServicos((l) => [...l, { sku: '', quantidade: '1' }])}>+ Outro serviço</Button>
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="descricaoServico">Descrição para o cliente (opcional)</Label>
            <Input id="descricaoServico" name="descricaoServico" defaultValue={e.descricao ?? ''} placeholder="Ex.: Reinstalação de 3 persianas do cliente" />
            <span className="text-xs text-muted-foreground">Em branco: vai o nome dos serviços.</span>
          </div>
        </Etapa>
      ) : tipo === 'CORTINA' ? (
        <>
          <Etapa n={2} titulo="Modelo pronto ou montar" tom="produto">
            {(modelos.length > 0 || modeloAtual) ? (
              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <SeletorProduto id="modeloCortina" rotulo="Modelo pronto" titulo="Modelos prontos" valor={modeloId} onEscolher={setModeloId}
                  vazio="Montar à mão (escolher tecido, forro e trilho)"
                  opcoes={[
                    ...(modeloId === 'COPIA' && modeloAtual ? [{ valor: 'COPIA', rotulo: modeloAtual.nome, detalhe: 'Modelo excluído; mantido neste item', caminho: [] }] : []),
                    ...modelos.map((m): OpcaoMenu => ({ valor: m.id, rotulo: m.nome, destaque: m.titulo, detalhe: CONFECCAO_MODELO[m.confeccao], caminho: [] })),
                  ]} />
                <span className="text-xs text-muted-foreground">Puxa tecidos, trilho, acessórios e mão de obra cadastrados no modelo.</span>
              </div>
            ) : passos ? (
              <p className="text-sm text-muted-foreground sm:col-span-2">Nenhum modelo pronto de cortina cadastrado: monte a cortina à mão no próximo passo.</p>
            ) : null}
            {modeloAtual && <ResumoModelo modelo={modeloAtual} nome={(sku) => obterProduto(sku)?.nome ?? sku} />}
            {!modeloAtual && passos && podeSalvarModelo && <SalvarComoModelo marcado={salvarModelo} onMarcar={setSalvarModelo} titulo={tituloModelo} onTitulo={setTituloModelo} />}
          </Etapa>
          {modeloAtual ? (
            <Etapa n={3} titulo="Tecido e barra" tom="produto">
              <SeletorCor key={`cm-${modeloAtual.tecidoSku}`} produto={obterProduto(modeloAtual.tecidoSku)} valor={e.cores?.[modeloAtual.tecidoSku]} rotulo="Cor do tecido primário" />
              {modeloAtual.secundarioSku && (
                <SeletorCor key={`cs-${modeloAtual.secundarioSku}`} produto={obterProduto(modeloAtual.secundarioSku)} valor={e.cores?.[modeloAtual.secundarioSku]} rotulo="Cor do tecido secundário" />
              )}
              {!passos && !cortinaMotor && (
                <SeletorCor key={`ct-${modeloAtual.trilhoSku}`} produto={obterProduto(modeloAtual.trilhoSku)} valor={e.cores?.[modeloAtual.trilhoSku]} rotulo="Cor do trilho" />
              )}
              <Selecao nome="numFolhas" rotulo="Folhas" valor={String(e.numFolhas ?? 2)} opcoes={[['2', '2 folhas'], ['1', '1 folha']]} />
              <Selecao nome="barra" rotulo="Tamanho da barra" valor={opcaoBarra(e.barra)} opcoes={BARRAS_CORTINA.map((b) => [b, `${Math.round(Number(b) * 100)} cm${b === BARRA_PADRAO ? ' (padrão)' : ''}`])} />
              <SelecaoTipoBarra tipos={porCategoria.tiposBarra} valor={e.tipoBarra} />
              <CampoTexto key={`f-${modeloAtual.id}`} nome="fator" rotulo="Fator do tecido primário" valor={e.modelo && e.tecido?.fator && e.tecido.fator !== modeloAtual.tecidoFator ? String(e.tecido.fator).replace('.', ',') : ''}
                dica={`Em branco: ${String(modeloAtual.tecidoFator ?? { WAVE: '2.8', PREGA: '3.0', FRANZIDO: '2.5' }[modeloAtual.confeccao]).replace('.', ',')}`} />
              {modeloAtual.secundarioSku && (
                <CampoTexto key={`fs-${modeloAtual.id}`} nome="fatorForro" rotulo="Fator do tecido secundário" valor={e.modelo && e.forro?.fator && e.forro.fator !== modeloAtual.secundarioFator ? String(e.forro.fator).replace('.', ',') : ''}
                  dica={`Em branco: ${String(modeloAtual.secundarioFator ?? '1.8').replace('.', ',')}`} />
              )}
              {modeloAtual.secundarioSku && <CaixaMesmaBarra marcado={Boolean(e.secundarioMesmaBarra)} />}
            </Etapa>
          ) : (
            <Etapa n={3} titulo="Tecido, forro e barra" tom="produto">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="confeccao">Confecção</Label>
              <select id="confeccao" name="confeccao" value={confeccao} onChange={(ev) => setConfeccao(ev.target.value)} className={classeSelect}>
                <option value="WAVE">Wave</option><option value="PREGA">Prega macho</option><option value="FRANZIDO">Franzido</option>
              </select>
            </div>
            <Selecao nome="numFolhas" rotulo="Folhas" valor={String(e.numFolhas ?? 2)} opcoes={[['2', '2 folhas'], ['1', '1 folha']]} />
              <Selecao nome="barra" rotulo="Tamanho da barra" valor={opcaoBarra(e.barra)} opcoes={BARRAS_CORTINA.map((b) => [b, `${Math.round(Number(b) * 100)} cm${b === BARRA_PADRAO ? ' (padrão)' : ''}`])} />
              <SelecaoTipoBarra tipos={porCategoria.tiposBarra} valor={e.tipoBarra} />
            <SeletorProduto nome="tecido" rotulo="Tecido" valorInicial={e.tecido?.sku} onEscolher={aoEscolher('tecido')} opcoes={porCategoria.tecidos.map((p) => opcaoProduto(p))} />
            <SeletorCor key={`ct-${tecidoSku}`} produto={obterProduto(tecidoSku)} valor={e.cores?.[tecidoSku]} rotulo="Cor do tecido" />
            <CampoTexto nome="fator" rotulo="Fator de franzimento" valor={e.tecido?.fator ? String(e.tecido.fator).replace('.', ',') : ''}
              dica={`Em branco: ${{ WAVE: '2,8', PREGA: '3,0', FRANZIDO: '2,5' }[confeccao] ?? ''} (padrão da loja)`} />
            <SeletorProduto nome="forro" rotulo="Forro" valorInicial={e.forro?.sku ?? ''} vazio="Sem forro" onEscolher={aoEscolher('forro')} opcoes={porCategoria.forros.map((p) => opcaoProduto(p))} />
            {escolha.forro && <SeletorCor key={`cf-${escolha.forro}`} produto={obterProduto(escolha.forro)} valor={e.cores?.[escolha.forro]} rotulo="Cor do forro" />}
            <CampoTexto nome="fatorForro" rotulo="Fator do forro" valor={e.forro?.fator ? String(e.forro.fator).replace('.', ',') : ''} dica="Em branco: 1,8 (padrão da loja)" />
            {escolha.forro && <CaixaMesmaBarra marcado={Boolean(e.secundarioMesmaBarra)} />}
            {porCategoria.maoObra.length > 0 && (
              <SeletorProduto key={`mdo-${confeccao}`} nome="maoObra" rotulo="Mão de obra da confecção" largo onEscolher={aoEscolher('maoObra')}
                valorInicial={e.skus?.maoObraTecido && e.confeccao === confeccao ? e.skus.maoObraTecido : (confeccao === 'WAVE' ? 'MDO-001' : porCategoria.maoObra.find((p) => /prega/i.test(p.nome))?.sku)}
                opcoes={porCategoria.maoObra.map((p) => opcaoProduto(p))} />
            )}
            </Etapa>
          )}
          <Etapa n={4} titulo="Trilho e acionamento" tom="acionamento">
          {passos && modeloAtual && !cortinaMotor && (
            <SeletorCor key={`ct-${modeloAtual.trilhoSku}`} produto={obterProduto(modeloAtual.trilhoSku)} valor={e.cores?.[modeloAtual.trilhoSku]} rotulo="Cor do trilho" />
          )}
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label>Acionamento</Label>
            {modeloMotorizado ? (
              <span className="text-sm">Motorizada (vem do modelo). O preço do trilho segue a faixa de 0,50 m da largura.</span>
            ) : (
            <div className="flex gap-2">
              {[false, true].map((m) => (
                <Button key={String(m)} type="button" size="sm" variant={cortinaMotor === m ? 'default' : 'outline'} onClick={() => setCortinaMotor(m)}>
                  {m ? 'Motorizada (trilho motorizado)' : 'Manual'}
                </Button>
              ))}
            </div>
            )}
          </div>
          {cortinaMotor ? (
            <>
              <SeletorProduto key={`tm-${modeloMotorizado ? modeloId : ''}`} nome="trilhoMotorizado" rotulo="Trilho motorizado" largo onEscolher={aoEscolher('trilhoMotorizado')}
                valorInicial={(modeloMotorizado && (!e.trilhoMotorizado || e.modelo?.id !== modeloId) ? modeloAtual?.trilhoSku : undefined) ?? e.trilhoMotorizado ?? porCategoria.trilhosMotorizados.find((p) => p.metadata?.modelo === (confeccaoAtual === 'WAVE' ? 'WAVE' : 'FRANZIDA'))?.sku}
                opcoes={opcoesMotor(confeccaoAtual === 'WAVE' ? 'WAVE' : 'FRANZIDA')} />
              {/* 1 trilho motorizado por TECIDO: com forro entra um 2º trilho Stander (o forro é sempre franzido). */}
              {(modeloAtual ? modeloAtual.secundarioSku : escolha.forro) && (
                <SeletorProduto key={`tmf-${modeloId}`} nome="trilhoMotorizadoForro" rotulo="Trilho motorizado do forro (Stander)" largo onEscolher={aoEscolher('trilhoMotorizadoForro')}
                  valorInicial={(e.trilhoMotorizadoForro as string | undefined) ?? modeloAtual?.trilhoSecundarioSku ?? porCategoria.trilhosMotorizados.find((p) => p.metadata?.modelo === 'FRANZIDA')?.sku}
                  opcoes={opcoesMotor('FRANZIDA')} />
              )}
              <Selecao nome="controle" rotulo="Controle remoto (não vem com o trilho)" valor={controlePadrao} largo
                opcoes={[['', 'Sem controle neste item (usa o de outra peça)'], ...porCategoria.controles.map((p) => [p.sku, `${p.nome} (${p.metadata.canais} canal/is)`] as [string, string])]} />
            </>
          ) : modeloAtual ? (passos ? <p className="text-xs text-muted-foreground sm:col-span-2">Trilho do modelo: {obterProduto(modeloAtual.trilhoSku)?.nome ?? modeloAtual.trilhoSku}.</p> : null) : (
            <>
            <SeletorProduto nome="trilho" rotulo="Trilho / varão" valorInicial={e.skus?.trilho} onEscolher={aoEscolher('trilho')} largo
              opcoes={porCategoria.trilhos.map((p) => ({ ...opcaoProduto(p), detalhe: `${p.sku}${p.tabelaBarrasCompleta ? ' · por barra' : ''}${sufixoStatus(p)}` }))} />
            <SeletorCor key={`ctr-${trilhoSku}`} produto={obterProduto(trilhoSku)} valor={e.cores?.[trilhoSku]} rotulo="Cor do trilho" />
            </>
          )}
          </Etapa>
        </>
      ) : (
        <>
          <Etapa n={2} titulo="Modelo pronto ou montar" tom="produto">
          {(modelosPersiana.length > 0 || modeloPerId) ? (
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <SeletorProduto id="modeloPersiana" rotulo="Modelo pronto" titulo="Modelos de persiana" valor={modeloPerId} onEscolher={escolherModeloPersiana}
                vazio="Montar à mão (escolher persiana e opções)"
                opcoes={[
                  ...(modeloPerId === 'COPIA' || (modeloPerId && !modeloPer) ? [{ valor: modeloPerId, rotulo: String(e.modelo?.nome ?? 'Modelo'), detalhe: 'Modelo excluído; mantido neste item', caminho: [] }] : []),
                  ...modelosPersiana.map((m): OpcaoMenu => ({ valor: m.id, rotulo: m.nome, destaque: m.titulo, detalhe: m.acionamento === 'MOTORIZADO' ? 'Motorizada' : 'Manual', caminho: [] })),
                ]} />
              <span className="text-xs text-muted-foreground">Puxa a persiana, o comando, as cores, o bandô e os itens do modelo. Depois é só escolher a cor.</span>
            </div>
          ) : passos ? (
            <p className="text-sm text-muted-foreground sm:col-span-2">Nenhum modelo pronto de persiana cadastrado: monte a persiana à mão no próximo passo.</p>
          ) : null}
          {!modeloPerId && passos && podeSalvarModelo && <SalvarComoModelo marcado={salvarModelo} onMarcar={setSalvarModelo} titulo={tituloModelo} onTitulo={setTituloModelo} />}
          </Etapa>
          {/* key pelo modelo: escolher outro modelo recarrega os campos com os valores dele. */}
          <Fragment key={`mp-${modeloPerId}`}>
          <Etapa n={passos ? 4 : 3} titulo="Cor e peças" tom="produto">
          <CampoCor key={`cor-${persianaAtual?.sku}`} cores={coresPersiana} valor={String((ep.cores as Record<string, string> | undefined)?.[persianaAtual?.sku ?? ''] ?? '')} />
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="numPecas">Peças (módulos)</Label>
            <select id="numPecas" value={numPecas} onChange={(ev) => setNumPecas(Number(ev.target.value))} className={classeSelect}>
              {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n === 1 ? '1 peça' : `${n} peças iguais`}</option>)}
            </select>
            <span className="text-xs text-muted-foreground">Divide a largura em peças iguais (vão maior que o tecido).</span>
          </div>
          {extrasModelo.some((x) => x.recomendado) && (
            <fieldset className="flex flex-col gap-1.5 sm:col-span-2">
              <legend className="mb-1 text-sm font-medium">Recomendados do modelo</legend>
              {extrasModelo.filter((x) => x.recomendado).map((x) => (
                <label key={x.sku} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="extraRecomendado" value={x.sku}
                    defaultChecked={ep.deModelo || !Array.isArray(ep.extras) || (ep.extras as ExtraPersiana[]).some((y) => y.sku === x.sku)} />
                  {obterProduto(x.sku)?.nome ?? x.sku} ({ROTULO_REGRA_EXTRA[x.regra].toLowerCase()}{x.quantidade && Number(x.quantidade) !== 1 ? ` x ${String(x.quantidade).replace('.', ',')}` : ''})
                </label>
              ))}
            </fieldset>
          )}
          {extrasModelo.some((x) => !x.recomendado) && (
            <p className="text-xs text-muted-foreground sm:col-span-2">
              Sempre incluído pelo modelo: {extrasModelo.filter((x) => !x.recomendado).map((x) => obterProduto(x.sku)?.nome ?? x.sku).join(', ')}.
            </p>
          )}
          </Etapa>
          <Etapa n={3} titulo={modeloPer || modeloPerId ? 'Persiana e comando (do modelo)' : 'Persiana e comando'} tom="acionamento">
          <DetalhesPersiana resumo={modeloPer || modeloPerId ? resumoPersiana(ep, persianaAtual?.nome) : null}>
          <SeletorProduto nome="persiana" rotulo="Persiana" valorInicial={ep.sku} onEscolher={aoEscolher('persiana')} opcoes={porCategoria.persianas.map((p) => opcaoProduto(p))} largo />
          <Selecao nome="acionamento" rotulo="Acionamento" valor={ep.acionamento ?? 'MANUAL'} opcoes={[['MANUAL', 'Manual'], ['MOTORIZADO', 'Motorizado']]} />
          {acionamentosDoModelo(persianaAtual).length > 0 && (
            <Selecao key={`ac-${persianaAtual?.sku}`} nome="modeloAcionamento" rotulo="Modelo de acionamento" largo
              valor={mesmaPersiana ? ep.modeloAcionamento ?? '' : ''}
              opcoes={[['', 'Não informar'], ...acionamentosDoModelo(persianaAtual).map((a) => [a, MODELOS_ACIONAMENTO[a] ?? `Modelo ${a}`] as [string, string])]} />
          )}
          <Selecao nome="ladoComando" rotulo="Lado do comando" valor={ep.ladoComando ?? 'DIREITO'} opcoes={[['DIREITO', 'Direito'], ['ESQUERDO', 'Esquerdo']]} />
          {!persianaMotorizada && (
            <Selecao nome="alturaComandoM" rotulo="Altura do comando" valor={ep.alturaComandoM ? Number(ep.alturaComandoM).toFixed(2) : ''}
              opcoes={[['', 'Padrão da fábrica'], ...[...new Set([...ALTURAS_COMANDO, ...(ep.alturaComandoM ? [Number(ep.alturaComandoM).toFixed(2)] : [])])].map((a) => [a, `${a.replace('.', ',')} m`] as [string, string])]} />
          )}
          <Selecao nome="corComponentes" rotulo="Cor dos componentes" valor={ep.corComponentes ?? ''}
            opcoes={[['', 'Não informar'], ...[...new Set([...CORES_COMPONENTES, ...(ep.corComponentes ? [String(ep.corComponentes)] : [])])].map((c) => [c, c] as [string, string])]} />
          <Selecao nome="sentidoEnrolamento" rotulo="Enrolamento" valor={ep.sentidoEnrolamento ?? 'NORMAL'} opcoes={[['NORMAL', 'Normal'], ['REVERSO', 'Reverso']]} />
          {/* Manual é só manual: controle e hub só aparecem na motorizada. */}
          {persianaMotorizada && (
            <>
              <Selecao nome="controle" rotulo="Controle remoto" valor={controlePadrao}
                opcoes={[['', 'Sem controle neste item (usa o de outra persiana)'], ...porCategoria.controles.map((p) => [p.sku, `${p.nome} (${p.metadata.canais} canal/is)`] as [string, string])]} />
              <CampoTexto nome="qtdHubs" rotulo="Hub Wi-Fi" valor={String(ep.qtdHubs ?? 0)} />
            </>
          )}
          {/* Bandô/sanefa e guia lateral só quando a linha tem a peça certa para ela. */}
          {((temBando(persianaAtual) && (opcoesBando.length > 0 || bandosDoModelo(persianaAtual).length === 0)) || temGuiaLateral(persianaAtual)) && (
            <div key={`ac-${persianaAtual?.sku}-${escolha.acionamento}`} className="flex flex-wrap gap-4 sm:col-span-2">
              {temBando(persianaAtual) && (opcoesBando.length > 0 || bandosDoModelo(persianaAtual).length === 0) && (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="possuiBando" defaultChecked={mesmaPersiana && Boolean(ep.possuiBando)} />
                  {opcoesBando.length === 1 ? `${obterProduto(opcoesBando[0]!)?.nome ?? rotuloBando(persianaAtual)} (opcional, à parte)` : `${rotuloBando(persianaAtual)} (opcional, à parte)`}
                </label>
              )}
              {temGuiaLateral(persianaAtual) && (
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="possuiGuiaLateral" defaultChecked={mesmaPersiana && Boolean(ep.possuiGuiaLateral)} /> Guia lateral</label>
              )}
            </div>
          )}
          {opcoesBando.length > 1 && (
            <Selecao key={`bd-${persianaAtual?.sku}-${escolha.acionamento}`} nome="skuBando" rotulo={`Modelo do ${rotuloBando(persianaAtual).toLowerCase()} (se marcado)`} largo
              valor={mesmaPersiana && ep.skuBando && opcoesBando.includes(ep.skuBando) ? ep.skuBando : opcoesBando[0]}
              opcoes={opcoesBando.map((sku) => [sku, `${obterProduto(sku)?.nome ?? sku} (${sku})`] as [string, string])} />
          )}
          {opcionais.length > 0 && (
            <fieldset key={`ad-${persianaAtual?.sku}-${escolha.acionamento}-${escolha.modeloAcionamento}`} className="flex flex-col gap-1.5 sm:col-span-2">
              <legend className="mb-1 text-sm font-medium">Opcionais desta linha</legend>
              {opcionais.map((a) => (
                <label key={a.codigo} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="adicional" value={a.codigo}
                    defaultChecked={mesmaPersiana && Array.isArray(ep.adicionais) && ep.adicionais.includes(a.codigo)} />
                  {textoAdicional(a)}
                </label>
              ))}
            </fieldset>
          )}
          </DetalhesPersiana>
          </Etapa>
          </Fragment>
        </>
      )}
      </Fragment>

      <Etapa n={ultima} titulo={tipo === 'SERVICO' ? 'Descrição' : 'Conferir e salvar'} tom="acionamento" vazio={tipo === 'SERVICO' && !inicial}>
        {passos && tipo !== 'SERVICO' && <ResumoItem linhas={resumoDoItem()} />}
        {tipo !== 'SERVICO' && (
          <QuadroRegras previa={previa} disponibilidade={regrasFixas.disponibilidade} tecido={regrasFixas.tecido} conferindo={Boolean(catalogo)}
            onDividir={tipo === 'PERSIANA' ? setNumPecas : undefined} />
        )}
        {inicial && (
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="descricaoComercial">Descrição na proposta</Label>
            <Input id="descricaoComercial" name="descricaoComercial" defaultValue={inicial.descricaoComercial} />
            <span className="text-xs text-muted-foreground">Mudando medida ou opção, a descrição é gerada de novo.</span>
          </div>
        )}
      </Etapa>
      </CtxEtapa.Provider>

      {erro && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive sm:col-span-2">{erro}</p>}
      {passos ? (
        <div className="sticky bottom-0 -mx-4 flex items-center gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
          {atual > 1
            ? <Button key="voltar" type="button" variant="outline" onClick={() => irPara(atual - 1)}>← Voltar</Button>
            : <Button key="cancelar" type="button" variant="ghost" onClick={onCancelar}>Cancelar</Button>}
          <span className="flex-1 text-center text-xs text-muted-foreground">Passo {atual} de {ultima}</span>
          {atual < ultima
            // keys diferentes e "Incluir" por requestSubmit: o clique em Avançar não pode virar envio no mesmo botão.
            ? <Button key="avancar" type="button" onClick={avancar}>Avançar →</Button>
            : <Button key="incluir" type="button" onClick={() => formRef.current?.requestSubmit()} className="bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-emerald-950 dark:hover:bg-emerald-400">✓ {inicial ? 'Salvar item' : 'Incluir item'}</Button>}
        </div>
      ) : (
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit">{inicial ? 'Salvar item' : 'Incluir item'}</Button>
          <Button type="button" variant="ghost" onClick={onCancelar}>Cancelar</Button>
        </div>
      )}
    </form>
  );

  if (!passos) return conteudo;
  // Passo a passo: tela cheia e focada (PC e iPhone), só o passo atual aparece.
  return (
    <div role="dialog" aria-modal="true" aria-label={titulo} className="fixed inset-0 z-[55] overflow-y-auto bg-background">
      <div ref={topoRef} className="mx-auto flex min-h-full max-w-3xl flex-col px-4 pt-4 sm:px-6">
        <div className="mb-3 flex items-center gap-2">
          <button type="button" onClick={onCancelar} className="rounded-md px-2 py-1 text-sm font-medium hover:bg-muted" aria-label="Fechar sem salvar">✕</button>
          <h2 className="flex-1 text-lg font-semibold">{titulo}{ambiente.trim() ? <span className="font-normal text-muted-foreground"> · {ambiente.trim()}</span> : null}</h2>
          <button type="button" className="text-xs text-muted-foreground underline" onClick={() => trocarClassico(true)}>Ver tudo numa tela</button>
        </div>
        {conteudo}
      </div>
    </div>
  );
}

const ROTULO_REGRA: Record<string, string> = {
  DESLIZANTE: 'deslizante', ENTRETELA: 'entretela', TERMINAL: '6 por cortina', GARRA: 'a cada 40 cm', ML_TECIDO: 'metros do tecido', ML_TRILHO: 'metros do trilho', FIXA: 'fixo',
};

/** O que o modelo escolhido leva (só leitura). */
function ResumoModelo({ modelo: m, nome }: { modelo: ModeloCortina; nome: (sku: string) => string }) {
  const conf = { WAVE: 'Wave', PREGA: 'Prega macho', FRANZIDO: 'Franzido' }[m.confeccao];
  const lista = (aplica: string) => m.acessorios.filter((a) => a.aplica === aplica).map((a) => `${nome(a.sku)} (${ROTULO_REGRA[a.regra] ?? a.regra})`).join(', ');
  const linhas: [string, string | null][] = [
    ['Confecção', conf],
    ['Tecido primário', nome(m.tecidoSku)],
    ['Acessórios do primário', lista('PRIMARIO') || null],
    ['Tecido secundário', m.secundarioSku ? nome(m.secundarioSku) : null],
    ['Acessórios do secundário', m.secundarioSku ? lista('SECUNDARIO') || null : null],
    ['Trilho', nome(m.trilhoSku)],
    ['Da cortina', lista('CORTINA') || null],
    ['Mão de obra', m.maoObraSku ? `${nome(m.maoObraSku)} (x largura do trilho)` : null],
  ];
  return (
    <dl className="grid gap-x-3 gap-y-1 rounded-md border bg-card px-3 py-2 text-sm sm:col-span-2 sm:grid-cols-[11rem_1fr]">
      {linhas.filter(([, v]) => v).map(([r, v]) => (
        <Fragment key={r}><dt className="text-muted-foreground">{r}</dt><dd>{v}</dd></Fragment>
      ))}
    </dl>
  );
}

function CampoMedida({ nome, rotulo, valor, dica }: { nome: string; rotulo: string; valor: string; dica?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={nome}>{rotulo}</Label>
      <Input id={nome} name={nome} inputMode="decimal" defaultValue={valor} required autoComplete="off" />
      {dica && <span className="text-xs text-muted-foreground">{dica}</span>}
    </div>
  );
}

function CampoTexto({ nome, rotulo, valor, dica }: { nome: string; rotulo: string; valor: string; dica?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={nome}>{rotulo}</Label>
      <Input id={nome} name={nome} inputMode="decimal" defaultValue={valor} autoComplete="off" />
      {dica && <span className="text-xs text-muted-foreground">{dica}</span>}
    </div>
  );
}

/** " · EM FALTA, previsão 10/12/2026" na lista de escolha (só o vendedor vê). */
/** Produto como linha do menu em níveis: o caminho da categoria vira as pastas. */
const CONFECCAO_MODELO: Record<string, string> = { WAVE: 'Wave', PREGA: 'Prega macho', FRANZIDO: 'Franzido' };

/** Linhas do quadro de atenção para produto escolhido que não está disponível. */
function disponibilidadeEscolhida(skus: (string | undefined)[], obter: (sku: string) => ProdutoCatalogo | undefined) {
  const r: { titulo: string; texto: string }[] = [];
  for (const sku of skus) {
    const p = sku ? obter(sku) : undefined;
    if (!p || !p.disponibilidade || p.disponibilidade === 'DISPONIVEL') continue;
    const extra = p.disponibilidade === 'FORA_DE_LINHA' ? ' Troque o produto: o orçamento não pode ser enviado com ele.'
      : p.disponibilidade === 'SOB_CONSULTA' ? ' Preço não é automático: confirme com o fornecedor; só o administrador envia.'
      : ' Confirme o prazo com o fornecedor.';
    r.push({ titulo: p.nome, texto: `${textoDisponibilidade(p.disponibilidade, p.previsaoDisponivel)}.${extra}` });
  }
  return r;
}

/** Barra salva no item ("0.4", 0.4) -> opção da lista ("0.40"); vazio = 20 cm. */
function opcaoBarra(v: unknown): string {
  const n = Number(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n.toFixed(2) : BARRA_PADRAO;
}

function Selecao({ nome, rotulo, valor, opcoes, largo }: { nome: string; rotulo: string; valor?: string; opcoes: [string, string][]; largo?: boolean }) {
  return (
    <div className={`flex flex-col gap-1.5 ${largo ? 'sm:col-span-2' : ''}`}>
      <Label htmlFor={nome}>{rotulo}</Label>
      <select id={nome} name={nome} defaultValue={valor ?? opcoes[0]?.[0]} className={classeSelect}>
        {opcoes.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </div>
  );
}

/**
 * Tipo de barra (Gabriel, 01/12/2026): abaixo do tamanho da barra. Padrão = sem custo (vem marcado em todo
 * orçamento). Os outros são adicionais da confecção cadastrados em Serviços › Mão de Obra Confecção:
 * cobram valor x largura do trilho e aparecem nos componentes do item.
 */
function SelecaoTipoBarra({ tipos, valor }: { tipos: ProdutoCatalogo[]; valor?: string }) {
  const nome = (p: ProdutoCatalogo) => p.nome.replace(/^tipo de barra\s*/i, '');
  const preco = (p: ProdutoCatalogo) => Number(p.precoVendaUnitario).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  return (
    <Selecao nome="tipoBarra" rotulo="Tipo de barra" valor={valor ?? ''}
      opcoes={[['', 'Padrão (sem custo)'], ...tipos.map((p) => [p.sku, `${nome(p)} · + ${preco(p)}/m`] as [string, string]),
        ...(valor && !tipos.some((p) => p.sku === valor) ? [[valor, `${valor} (não está mais no Catálogo)`] as [string, string]] : [])]} />
  );
}

/** Vão Inteiro Por Junção (Gabriel, 01/12/2026): aviso azul, informativo (não é erro nem custo a mais). */
export function AvisoVaoInteiro({ texto }: { texto: string }) {
  return (
    <div role="note" className="rounded-md border border-sky-500/60 bg-sky-50 px-3 py-2 text-sm text-sky-950 dark:bg-sky-950/30 dark:text-sky-100">
      <p className="font-semibold">↔ {ROTULO_VAO_INTEIRO}</p>
      <p className="mt-0.5">{texto.replace(/^Vão Inteiro Por Junção:\s*l/, 'L').replace(/(\d)\.(\d{2})(?=\s?m)/g, '$1,$2')}</p>
    </div>
  );
}

/** Opção da cortina com tecido secundário: secundário com a mesma barra do principal (pode ir por altura). */
function CaixaMesmaBarra({ marcado }: { marcado: boolean }) {
  return (
    <label className="flex items-start gap-2 text-sm sm:col-span-2">
      <input type="checkbox" name="secundarioMesmaBarra" defaultChecked={marcado} className="mt-0.5" />
      <span>Tecido secundário segue a mesma barra do principal
        <span className="block text-xs text-muted-foreground">Desmarcado: o secundário usa a sobra do rolo como barra. Marcado: mesma barra; se não couber no rolo, vai por altura (em tiras).</span>
      </span>
    </label>
  );
}

/**
 * Quadro de regras do fabricante. Só para o vendedor: não vai para o PDF.
 * Mostra SÓ o que foge do padrão com a medida digitada; se nada foge, um check verde.
 * Exceção: a regra do tecido da cortina (largura do rolo / corte em tiras) aparece sempre.
 */
export function QuadroRegras({ previa, disponibilidade, tecido, conferindo, onDividir }: {
  previa: { avisos: { critico: boolean; texto: string; pecas?: number }[]; conclusao?: string[]; vaoInteiro?: string } | null;
  disponibilidade: { titulo: string; texto: string }[];
  tecido: { titulo: string; texto: string }[];
  conferindo: boolean;
  /** Persiana: botão "Dividir em N peças" quando a largura passa do máximo do tecido. */
  onDividir?: (pecas: number) => void;
}) {
  const avisos: { critico: boolean; texto: string; pecas?: number }[] = [...disponibilidade.map((r) => ({ critico: false, texto: `${r.titulo}: ${r.texto}` })), ...(previa?.avisos ?? [])];
  const dividir = onDividir ? Math.max(0, ...avisos.map((a) => a.pecas ?? 0)) : 0;
  return (
    <div className="flex flex-col gap-2 sm:col-span-2">
      {previa?.vaoInteiro && <AvisoVaoInteiro texto={previa.vaoInteiro} />}
      {avisos.length > 0 ? (
        <div role="note" className="rounded-md border border-amber-500/60 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
          <p className="font-semibold">⚠ Atenção: fora do padrão do fabricante</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {avisos.map((a, n) => <li key={n} className={a.critico ? 'font-medium text-red-700 dark:text-red-300' : ''}>{a.critico ? 'Crítico: ' : ''}{a.texto.replace(/(\d)\.(\d{2})(?=\s?m)/g, '$1,$2')}</li>)}
          </ul>
          {dividir > 1 && (
            <Button type="button" size="sm" className="mt-2" onClick={() => onDividir!(Math.min(6, dividir))}>Dividir em {Math.min(6, dividir)} peças</Button>
          )}
          <p className="mt-1 text-xs opacity-80">Só para você. O cliente não vê isto na proposta.</p>
        </div>
      ) : previa ? (
        <div role="status" className="flex items-center gap-2 rounded-md border border-emerald-500/50 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100">
          <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-xs text-white">✓</span>
          A peça segue os padrões normais do fabricante.
        </div>
      ) : conferindo ? (
        <p className="text-xs text-muted-foreground">Informe as medidas para conferir as regras do fabricante.</p>
      ) : null}
      {previa?.conclusao?.length ? (
        // Conclusão do corte (padrão ou por altura), em uma linha por tecido.
        <div role="note" className="rounded-md border px-3 py-2 text-xs text-muted-foreground">
          {previa.conclusao.map((t, n) => <p key={n}>{t.replace(/(\d)\.(\d{2})(?=\s?m)/g, '$1,$2')}</p>)}
        </div>
      ) : tecido.length > 0 && (
        <div role="note" className="rounded-md border px-3 py-2 text-xs text-muted-foreground">
          {tecido.map((r, n) => <p key={n}><span className="font-medium">{r.titulo}:</span> {r.texto}</p>)}
        </div>
      )}
    </div>
  );
}

/** Cor do tecido: com lista no cadastro do produto, escolha obrigatória; sem lista, o vendedor digita. */
function CampoCor({ cores, valor }: { cores: { nome: string; alerta: string }[]; valor: string }) {
  const [cor, setCor] = useState(valor);
  const atual = cores.find((c) => c.nome === cor);
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="corTecido">Cor do tecido{cores.length ? ' *' : ''}</Label>
      {cores.length > 0 ? (
        <select id="corTecido" name="corTecido" value={cor} onChange={(ev) => setCor(ev.target.value)} className={classeSelect}>
          <option value="">Escolha a cor…</option>
          {cores.filter((c) => c.alerta !== 'FORA_DE_LINHA' || c.nome === valor).map((c) => (
            <option key={c.nome} value={c.nome}>{c.nome}{c.alerta === 'EM_FALTA' ? ' (em falta)' : c.alerta === 'FORA_DE_LINHA' ? ' (fora de linha)' : ''}</option>
          ))}
        </select>
      ) : (
        <Input id="corTecido" name="corTecido" value={cor} onChange={(ev) => setCor(ev.target.value)} maxLength={60} autoComplete="off" placeholder="Ex.: Branco" />
      )}
      {atual && atual.alerta !== 'DISPONIVEL' && (
        <span role="alert" className="text-xs font-medium text-red-700 dark:text-red-300">
          {atual.alerta === 'EM_FALTA' ? 'Cor em falta na fábrica: confirme o prazo antes de vender.' : 'Cor fora de linha: escolha outra.'}
        </span>
      )}
    </div>
  );
}

/** Texto curto do que o modelo já define (aparece fechado; "Mudar" abre os campos). */
function resumoPersiana(ep: Record<string, any>, nome?: string): string { // eslint-disable-line @typescript-eslint/no-explicit-any
  const partes = [
    nome,
    ep.acionamento === 'MOTORIZADO' ? 'motorizada' : 'manual',
    `comando ${ep.ladoComando === 'ESQUERDO' ? 'esquerdo' : 'direito'}${ep.acionamento !== 'MOTORIZADO' ? (ep.alturaComandoM ? ` ${Number(ep.alturaComandoM).toFixed(2).replace('.', ',')} m` : ' altura padrão') : ''}`,
    ep.corComponentes ? `componentes: ${String(ep.corComponentes)}` : null,
    ep.possuiBando ? 'com bandô' : null,
    ep.possuiGuiaLateral ? 'guia lateral' : null,
  ];
  return partes.filter(Boolean).join(' · ');
}

/**
 * Com modelo: os detalhes ficam guardados num bloco fechado (o vendedor só abre para mudar algo).
 * Os campos continuam no formulário mesmo fechado. Sem modelo: tudo aberto, como sempre.
 */
function DetalhesPersiana({ resumo, children }: { resumo: string | null; children: React.ReactNode }) {
  if (resumo === null) return <>{children}</>;
  return (
    <details className="group rounded-md border bg-card sm:col-span-2">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 text-sm">
        <span><span className="font-medium">Do modelo:</span> {resumo}</span>
        <span className="shrink-0 text-xs font-medium underline group-open:hidden">Mudar</span>
        <span className="hidden shrink-0 text-xs font-medium underline group-open:inline">Fechar</span>
      </summary>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 border-t p-3 sm:grid-cols-2">{children}</div>
    </details>
  );
}

// ---------------------------------------------------------------- passo a passo (Gabriel, 01/12/2026)

const ETAPAS_CORTINA = ['Ambiente e medidas', 'Modelo', 'Tecido e barra', 'Trilho e acionamento', 'Conferir'];
const ETAPAS_PERSIANA = ['Ambiente e medidas', 'Modelo', 'Persiana e comando', 'Cor e peças', 'Conferir'];
const ETAPAS_SERVICO = ['Ambiente', 'Serviços'];
const AMBIENTES_PADRAO = ['Sala', 'Quarto', 'Suíte', 'Cozinha', 'Escritório'];

const CtxEtapa = createContext<{ passos: boolean; atual: number }>({ passos: false, atual: 1 });

/** Cor discreta da borda de cada bloco: azul = medidas, marca = produto, verde = acionamento/conferência. */
const TOM = {
  medida: { borda: 'border-l-sky-500', texto: 'text-sky-700 dark:text-sky-300' },
  produto: { borda: 'border-l-[var(--marca-1)]', texto: 'text-[var(--marca-1)]' },
  acionamento: { borda: 'border-l-emerald-500', texto: 'text-emerald-700 dark:text-emerald-300' },
} as const;

/**
 * Um bloco de um passo. No passo a passo vira um cartão com borda colorida e só aparece no passo atual
 * (os campos escondidos continuam no formulário). Na tela única (modelo anterior) não muda nada.
 */
function Etapa({ n, titulo, tom, vazio, children }: { n: number; titulo: string; tom: keyof typeof TOM; vazio?: boolean; children: React.ReactNode }) {
  const { passos, atual } = useContext(CtxEtapa);
  if (vazio) return null;
  if (!passos) return <>{children}</>;
  return (
    <section aria-label={titulo} className={`${atual === n ? 'grid' : 'hidden'} grid-cols-[minmax(0,1fr)] gap-4 rounded-lg border border-l-4 bg-card p-4 shadow-sm sm:grid-cols-2 ${TOM[tom].borda}`}>
      <h3 className={`text-sm font-semibold uppercase tracking-wide sm:col-span-2 ${TOM[tom].texto}`}>{titulo}</h3>
      {children}
    </section>
  );
}

/** Barra numerada dos passos. Passo já visto pode ser aberto direto. */
function Passos({ etapas, atual, visitado, avisos, onIr }: { etapas: string[]; atual: number; visitado: number; avisos: number; onIr: (n: number) => void }) {
  return (
    <ol className="flex gap-1 overflow-x-auto pb-1" aria-label="Passos">
      {etapas.map((nome, i) => {
        const n = i + 1;
        const estado = n === atual ? 'atual' : n <= visitado ? 'visto' : 'futuro';
        return (
          <li key={nome} className="min-w-0 flex-1">
            <button type="button" disabled={estado === 'futuro'} onClick={() => onIr(n)} aria-current={estado === 'atual' ? 'step' : undefined}
              className="flex w-full flex-col items-center gap-1 rounded-md px-1 py-1 text-center disabled:cursor-default">
              <span className={`relative flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold ${
                estado === 'atual' ? 'faixa-marca text-white shadow' : estado === 'visto' ? 'border-2 border-emerald-500 text-emerald-700 dark:text-emerald-300' : 'border border-border text-muted-foreground'}`}>
                {estado === 'visto' ? '✓' : n}
                {n === etapas.length && avisos > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] text-white" title="Avisos para conferir">{avisos}</span>
                )}
              </span>
              <span className={`w-full truncate text-[11px] leading-tight ${estado === 'atual' ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}>{nome}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** Ambiente: toques rápidos nos mais comuns (e nos já usados neste orçamento) ou digita outro. O digitado não vira lista fixa. */
function CampoAmbiente({ valor, onValor, ambientes }: { valor: string; onValor: (v: string) => void; ambientes: string[] }) {
  const opcoes = [...new Set([...AMBIENTES_PADRAO, ...ambientes])];
  return (
    <div className="flex flex-col gap-1.5 sm:col-span-2">
      <Label htmlFor="ambiente">Ambiente</Label>
      <div className="flex flex-wrap gap-2">
        {opcoes.map((a) => (
          <button key={a} type="button" onClick={() => onValor(a)}
            className={`rounded-full border px-3 py-1 text-sm transition-colors ${valor.trim() === a ? 'border-sky-500 bg-sky-50 font-medium text-sky-900 dark:bg-sky-950/40 dark:text-sky-100' : 'hover:bg-muted'}`}>
            {a}
          </button>
        ))}
      </div>
      <Input id="ambiente" name="ambiente" value={valor} onChange={(ev) => onValor(ev.target.value)} placeholder="Ou digite outro (ex.: Quarto casal)" autoComplete="off" />
    </div>
  );
}

/** Montagem à mão: opção de guardar como modelo pronto (só administrador). */
function SalvarComoModelo({ marcado, onMarcar, titulo, onTitulo }: { marcado: boolean; onMarcar: (v: boolean) => void; titulo: string; onTitulo: (v: string) => void }) {
  return (
    <div className="flex flex-col gap-2 rounded-md border border-dashed px-3 py-2 sm:col-span-2">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={marcado} onChange={(ev) => onMarcar(ev.target.checked)} />
        Salvar esta montagem como modelo pronto
      </label>
      {marcado && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="tituloModelo">Título do modelo *</Label>
          <Input id="tituloModelo" value={titulo} maxLength={60} onChange={(ev) => onTitulo(ev.target.value)} placeholder="Ex.: WAVE LINHO + BLACKOUT" autoComplete="off" />
          <span className="text-xs text-muted-foreground">Monte nos próximos passos. Ao incluir o item, o modelo é salvo no Catálogo.</span>
        </div>
      )}
    </div>
  );
}

/** Resumo do que vai ser incluído (último passo). */
function ResumoItem({ linhas }: { linhas: [string, string][] }) {
  if (!linhas.length) return null;
  return (
    <dl className="grid gap-x-3 gap-y-1 rounded-md border bg-muted/40 px-3 py-2 text-sm sm:col-span-2 sm:grid-cols-[9rem_1fr]">
      {linhas.map(([r, v]) => <Fragment key={r}><dt className="text-muted-foreground">{r}</dt><dd className="font-medium">{v}</dd></Fragment>)}
    </dl>
  );
}

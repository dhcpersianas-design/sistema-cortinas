/**
 * Árvore de navegação para escolher produto por menu (Gabriel, 28/11/2026):
 * categoria › subcategoria › produto, em vez de uma lista aberta enorme.
 *
 * Tudo sai do caminho da categoria que já vem com cada produto ("Persianas › Rolo › Screen"),
 * então funciona offline com o catálogo guardado no aparelho, sem chamada nova à API.
 *
 * Regras:
 * - O começo comum some (na lista de persianas, todas são "Persianas": abre direto nos tipos).
 * - Pasta com uma pasta só dentro é pulada (não faz o vendedor tocar à toa).
 * - Categoria final com muitos produtos (> LIMITE_GRUPO) ganha pastas automáticas pela
 *   primeira palavra do nome (Voil, Blackout, Linho…), ou pelas duas primeiras quando a
 *   primeira é igual em todos (Vertical Tecido / Vertical PVC). Só agrupa quando isso ajuda:
 *   pelo menos 2 pastas de 3 ou mais; o que sobra fica solto (até 4) ou vai para "Outros".
 */

export type OpcaoMenu = {
  valor: string;
  /** Texto principal da linha (nome do produto). */
  rotulo: string;
  /** Texto pequeno embaixo (código, aviso de disponibilidade). */
  detalhe?: string;
  /** Título de identificação em destaque acima do rótulo, entre [ ] (modelos de cortina; só interno). */
  destaque?: string | null;
  /** Ícone do modelo pronto (chave de TipoIcone), mostrado à esquerda da linha. */
  icone?: { tipo: string; forro?: boolean; motor?: boolean };
  /** Caminho da categoria, do topo para baixo. Vazio = fica na raiz. */
  caminho: string[];
};

export type NoMenu = {
  /** Identificador estável do nó (caminho dos nomes). */
  id: string;
  nome: string;
  pastas: NoMenu[];
  itens: OpcaoMenu[];
  /** Quantos produtos há aqui dentro, contando as subpastas. */
  total: number;
};

export const LIMITE_GRUPO = 15;
const MIN_POR_PASTA = 3;
const MAX_SOLTOS = 4;

const comparar = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' });

/** Separa o caminho "A › B › C" que a API manda em cada produto. */
export function partesCaminho(categoria: string | undefined | null): string[] {
  return String(categoria ?? '').split('›').map((s) => s.trim()).filter(Boolean);
}

export function montarArvore(opcoes: OpcaoMenu[], nomeRaiz = 'Todos'): NoMenu {
  const raiz: NoMenu = { id: '', nome: nomeRaiz, pastas: [], itens: [], total: 0 };
  for (const o of opcoes) {
    let no = raiz;
    for (const parte of o.caminho) {
      let filho = no.pastas.find((p) => p.nome === parte);
      if (!filho) {
        filho = { id: no.id ? `${no.id}›${parte}` : parte, nome: parte, pastas: [], itens: [], total: 0 };
        no.pastas.push(filho);
      }
      no = filho;
    }
    no.itens.push(o);
  }
  // Começo comum: enquanto a raiz só tem uma pasta e nenhum produto solto, desce nela.
  let topo = raiz;
  while (topo.itens.length === 0 && topo.pastas.length === 1) topo = topo.pastas[0]!;
  const r = arrumar(topo);
  return { ...r, nome: topo === raiz ? nomeRaiz : r.nome };
}

function arrumar(no: NoMenu): NoMenu {
  let pastas = no.pastas.map(arrumar);
  // Pasta que só tem uma pasta dentro (e nenhum produto): junta as duas.
  pastas = pastas.map((p) => {
    let q = p;
    while (q.itens.length === 0 && q.pastas.length === 1) {
      const f = q.pastas[0]!;
      q = { ...f, nome: `${q.nome} › ${f.nome}` };
    }
    return q;
  });
  const itens = [...no.itens].sort((a, b) => comparar(a.rotulo, b.rotulo));
  let r: NoMenu = { ...no, pastas, itens, total: itens.length + pastas.reduce((s, p) => s + p.total, 0) };
  if (pastas.length === 0 && itens.length > LIMITE_GRUPO) r = agruparPorNome(r);
  return r;
}

/** Pastas automáticas pelo começo do nome, só quando ajudam. */
function agruparPorNome(no: NoMenu): NoMenu {
  for (const palavras of [1, 2]) {
    const grupos = new Map<string, OpcaoMenu[]>();
    for (const o of no.itens) {
      const chave = o.rotulo.split(/\s+/).slice(0, palavras).join(' ');
      // Mesma palavra com maiúscula/minúscula diferente cai no mesmo grupo.
      const existente = [...grupos.keys()].find((k) => comparar(k, chave) === 0) ?? chave;
      grupos.set(existente, [...(grupos.get(existente) ?? []), o]);
    }
    if (grupos.size < 2) continue; // todo mundo começa igual: tenta com mais uma palavra
    const grandes = [...grupos].filter(([, l]) => l.length >= MIN_POR_PASTA);
    const resto = [...grupos].filter(([, l]) => l.length < MIN_POR_PASTA).flatMap(([, l]) => l);
    if (grandes.length < 2 || resto.length > no.itens.length / 2) return no;
    const pastas: NoMenu[] = grandes
      .sort(([a], [b]) => comparar(a, b))
      .map(([nome, l]) => ({ id: `${no.id}›#${nome}`, nome, pastas: [], itens: l, total: l.length }));
    // Poucos que sobram ficam soltos ao lado das pastas; muitos vão para "Outros".
    if (resto.length > MAX_SOLTOS) pastas.push({ id: `${no.id}›#outros`, nome: 'Outros', pastas: [], itens: resto, total: resto.length });
    return { ...no, pastas, itens: resto.length > MAX_SOLTOS ? [] : resto };
  }
  return no;
}

/** Caminho de nós (da raiz até a pasta) onde está a opção com este valor. */
export function caminhoAte(raiz: NoMenu, valor: string): NoMenu[] | null {
  if (raiz.itens.some((o) => o.valor === valor)) return [raiz];
  for (const p of raiz.pastas) {
    const c = caminhoAte(p, valor);
    if (c) return [raiz, ...c];
  }
  return null;
}

const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Busca por nome ou código, todas as palavras, sem ligar para acento. */
export function buscarOpcoes(opcoes: OpcaoMenu[], termo: string): OpcaoMenu[] {
  const partes = normalizar(termo).split(/\s+/).filter(Boolean);
  if (!partes.length) return [];
  return opcoes
    .filter((o) => {
      const alvo = normalizar(`${o.destaque ?? ''} ${o.rotulo} ${o.detalhe ?? ''} ${o.valor} ${o.caminho.join(' ')}`);
      return partes.every((p) => alvo.includes(p));
    })
    .sort((a, b) => comparar(a.rotulo, b.rotulo));
}

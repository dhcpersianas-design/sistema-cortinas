/**
 * Mensagens rápidas para o WhatsApp (Gabriel, 01/12/2026): troca das variáveis e link do WhatsApp.
 * Sem dependências, para rodar no navegador (também sem internet) e no teste (mensagens-rapidas.test.ts).
 */

export type VariaveisMensagem = { nome: string; saudacao: string; vendedor: string; loja: string; instagram: string };

/** Variáveis que o administrador pode usar no texto (botões do editor). */
export const VARIAVEIS: { chave: keyof VariaveisMensagem; rotulo: string }[] = [
  { chave: 'nome', rotulo: 'Nome do cliente' },
  { chave: 'saudacao', rotulo: 'Bom dia / Boa tarde / Boa noite' },
  { chave: 'vendedor', rotulo: 'Seu nome' },
  { chave: 'loja', rotulo: 'Nome da loja' },
  { chave: 'instagram', rotulo: 'Instagram da loja' },
];

/** Bom dia (até 11h59), Boa tarde (até 17h59), Boa noite, no horário de Curitiba. */
export function saudacaoAgora(agora = new Date()): string {
  const h = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: 'America/Sao_Paulo' }).format(agora)) % 24;
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

/** Só o primeiro nome, com a 1ª letra maiúscula ("maria clara" -> "Maria"). */
export function primeiroNome(nome: string): string {
  const p = nome.trim().split(/\s+/)[0] ?? '';
  return p ? p[0]!.toLocaleUpperCase('pt-BR') + p.slice(1) : '';
}

/**
 * Troca {nome}, {saudacao}, {vendedor}, {loja} e {instagram} no texto.
 * - {nome} vazio some junto com a vírgula ou espaço antes ("Oi, {nome}!" -> "Oi!").
 * - Outra variável vazia tira a linha inteira (ex.: Instagram não cadastrado).
 * - Variável desconhecida fica como está, para o administrador perceber o erro de digitação.
 */
export function preencherMensagem(texto: string, v: VariaveisMensagem): string {
  const valores: Record<string, string> = { ...v, nome: primeiroNome(v.nome) };
  let t = valores.nome ? texto : texto.replace(/[ \t]*,?[ \t]*\{nome\}/gi, '');
  t = t
    .split('\n')
    .filter((linha) => !/\{(saudacao|vendedor|loja|instagram)\}/i.test(linha) || [...linha.matchAll(/\{(saudacao|vendedor|loja|instagram)\}/gi)].every((m) => (valores[m[1]!.toLowerCase()] ?? '').trim()))
    .join('\n');
  t = t.replace(/\{(nome|saudacao|vendedor|loja|instagram)\}/gi, (_, k: string) => valores[k.toLowerCase()] ?? '');
  // Se a mensagem começar sem saudação e sem nome ("! Tudo bem?"), não deixa pontuação solta no começo.
  return t.replace(/^[ \t]*[!,.][ \t]*/, '').trim();
}

/**
 * Link do WhatsApp com o texto pronto. Com número: abre a conversa daquele cliente.
 * Sem número: o WhatsApp pede para escolher o contato.
 * Aceita "(41) 98837-5657", "41988375657", "+55 41 98837-5657"; número de outro país (com +) fica como está.
 */
export function linkWhatsappMensagem(telefone: string, texto: string): string {
  const digitos = numeroWhatsapp(telefone);
  return `https://wa.me/${digitos ?? ''}?text=${encodeURIComponent(texto)}`;
}

export function numeroWhatsapp(telefone: string): string | null {
  const bruto = telefone.trim();
  let n = bruto.replace(/\D/g, '');
  if (!n) return null;
  if (bruto.startsWith('+')) return n.length >= 8 ? n : null;
  if (n.startsWith('00')) n = n.slice(2);
  if (n.startsWith('0') && (n.length === 11 || n.length === 12)) n = n.slice(1);
  if (n.length === 10 || n.length === 11) return `55${n}`;
  if ((n.length === 12 || n.length === 13) && n.startsWith('55')) return n;
  return null;
}

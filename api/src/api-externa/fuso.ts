/**
 * Fuso da API (Gabriel, 17/12/2026): toda data e hora entra e sai em America/Sao_Paulo, com o deslocamento explícito (ex.: -03:00).
 * Entrada: ISO com deslocamento (2026-12-18T14:00:00-03:00) ou hora local sem deslocamento (2026-12-18T14:00), lida como São Paulo.
 */
export const FUSO = 'America/Sao_Paulo';

const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: FUSO, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function partes(d: Date) {
  return Object.fromEntries(fmt.formatToParts(d).map((p) => [p.type, p.value])) as Record<string, string>;
}
/** Minutos a leste de UTC no instante dado (São Paulo: -180). */
function deslocamentoMin(d: Date): number {
  const p = partes(d);
  const comoUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return Math.round((comoUtc - Math.floor(d.getTime() / 1000) * 1000) / 60_000);
}

/** Texto do Postgres ("2026-12-22 10:00:00-03") → ISO ("2026-12-22T10:00:00-03:00"). */
function normalizar(s: string): string {
  return s.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00').replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
}

/** Instante → "2026-12-18T14:00:00-03:00". */
export function paraSP(v: Date | string): string {
  const d = typeof v === 'string' ? new Date(normalizar(v)) : v;
  if (Number.isNaN(d.getTime())) return String(v);
  const p = partes(d);
  const off = deslocamentoMin(d);
  const sinal = off < 0 ? '-' : '+';
  const a = Math.abs(off);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${sinal}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}

/** Hora local de São Paulo sem deslocamento → instante ISO com deslocamento. */
export function deSP(local: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(local);
  if (!m) throw new Error('Data/hora inválida.');
  const chute = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +(m[6] ?? 0));
  let real = chute - deslocamentoMin(new Date(chute)) * 60_000;
  real = chute - deslocamentoMin(new Date(real)) * 60_000;
  return paraSP(new Date(real));
}

const ISO_INSTANTE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}(:?\d{2})?)$/;

/** Converte, em qualquer profundidade, Date e instantes ISO (UTC) para São Paulo com deslocamento explícito. Datas só de dia ficam como estão. */
export function comFuso<T>(v: T): T {
  if (v instanceof Date) return paraSP(v) as unknown as T;
  if (typeof v === 'string') return (ISO_INSTANTE.test(v) ? paraSP(v) : v) as unknown as T;
  if (Array.isArray(v)) return v.map((x) => comFuso(x)) as unknown as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, comFuso(x)])) as T;
  return v;
}

/**
 * Provedores GRATUITOS da logística (Gabriel, 16/12/2026), trocáveis por configuração (variáveis de ambiente, sem chave no código):
 *  - BrasilAPI (CEP v2): coordenada aproximada do CEP e dados da rua (GEO_BRASILAPI_URL);
 *  - Nominatim (OpenStreetMap): endereço completo, e reserva quando o CEP não resolve (GEO_NOMINATIM_URL);
 *  - OSRM: distância e tempo por rua, SEM trânsito (GEO_OSRM_URL).
 * Regras de uso do Nominatim público: no máximo 1 requisição por segundo no total da aplicação, User-Agent que identifica o sistema,
 * resultado guardado para sempre (geo_cache) e nenhuma consulta em massa ao abrir telas (fila lenta, um por vez).
 * Aos provedores vai SÓ rua, número, bairro, cidade e CEP: nunca nome, telefone ou outro dado do cliente.
 * Se um provedor cair ou bloquear, as funções devolvem null/'indisponivel' e o sistema segue sem sugestão (nunca trava o agendamento).
 */
export type Endereco = { cep?: string | null; logradouro?: string | null; numero?: string | null; bairro?: string | null; cidade?: string | null; uf?: string | null; texto?: string | null };
export type Achado = { lat: number; lon: number; origem: 'CEP' | 'ENDERECO'; endereco?: Partial<Endereco> };
/** 'nao_achou' = o provedor respondeu e não conhece o endereço; 'indisponivel' = caiu, bloqueou ou está desligado (tentar depois). */
export type ResultadoGeo = { achou: Achado } | { falha: 'nao_achou' | 'indisponivel' };
export type Matriz = { km: number[][]; min: number[][] } | null;

export type Provedor = {
  geocodificar(e: Endereco, dicaCidade?: { cidade?: string | null; uf?: string | null }): Promise<ResultadoGeo>;
  /** Matriz de distâncias por rua entre pontos (km e minutos). null = indisponível. */
  matriz(pontos: { lat: number; lon: number }[]): Promise<Matriz>;
  /** Rota completa passando pelos pontos na ordem: trechos e traçado (lat/lon). null = indisponível. */
  rota(pontos: { lat: number; lon: number }[]): Promise<{ trechos: { km: number; min: number }[]; tracado: [number, number][] } | null>;
};

const esperar = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Fila global: no máximo 1 requisição por intervalo (padrão 1,1 s), mesmo com várias chamadas ao mesmo tempo. */
export function criarLimitador(intervaloMs: number) {
  let proximo = 0;
  let fila: Promise<unknown> = Promise.resolve();
  return <T>(fn: () => Promise<T>): Promise<T> => {
    const r = fila.then(async () => {
      const espera = proximo - Date.now();
      if (espera > 0) await esperar(espera);
      proximo = Date.now() + intervaloMs;
      return fn();
    });
    fila = r.catch(() => undefined);
    return r;
  };
}

const sohDigitos = (s?: string | null) => (s ?? '').replace(/\D/g, '');
export const cepValido = (s?: string | null) => sohDigitos(s).length === 8;
const num = (v: unknown) => (typeof v === 'string' || typeof v === 'number') && Number.isFinite(Number(v)) && String(v).trim() !== '' ? Number(v) : null;

export function provedoresPadrao(env: NodeJS.ProcessEnv = process.env, buscar: typeof fetch = fetch): Provedor {
  const url = (v: string | undefined, padrao: string) => (v?.trim() || padrao).replace(/\/+$/, '');
  const brasil = url(env.GEO_BRASILAPI_URL, 'https://brasilapi.com.br');
  const nominatim = url(env.GEO_NOMINATIM_URL, 'https://nominatim.openstreetmap.org');
  const osrm = url(env.GEO_OSRM_URL, 'https://router.project-osrm.org');
  const agente = env.GEO_USER_AGENT?.trim() || `SistemaDHC-Agenda (logistica de agenda; uso interno)`;
  const desligado = env.GEO_DESLIGADO === '1';
  const limiteNominatim = criarLimitador(1100);
  const limiteOsrm = criarLimitador(1100);

  async function json(u: string, limite?: <T>(f: () => Promise<T>) => Promise<T>): Promise<{ status: number; corpo: unknown } | null> {
    const chamar = async () => {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 8000);
      try {
        const r = await buscar(u, { headers: { 'User-Agent': agente, Accept: 'application/json' }, signal: ctl.signal });
        const corpo = r.status === 200 ? await r.json().catch(() => null) : null;
        return { status: r.status, corpo };
      } finally { clearTimeout(t); }
    };
    try { return await (limite ? limite(chamar) : chamar()); } catch { return null; }
  }

  async function porCep(cep: string): Promise<ResultadoGeo> {
    const r = await json(`${brasil}/api/cep/v2/${sohDigitos(cep)}`);
    if (!r) return { falha: 'indisponivel' };
    if (r.status === 404 || r.status === 400) return { falha: 'nao_achou' };
    if (r.status !== 200 || !r.corpo || typeof r.corpo !== 'object') return { falha: 'indisponivel' };
    const c = r.corpo as { street?: string; neighborhood?: string; city?: string; state?: string; location?: { coordinates?: { latitude?: unknown; longitude?: unknown } } };
    const lat = num(c.location?.coordinates?.latitude), lon = num(c.location?.coordinates?.longitude);
    if (lat === null || lon === null) return { falha: 'nao_achou' };
    return { achou: { lat, lon, origem: 'CEP', endereco: { logradouro: c.street ?? null, bairro: c.neighborhood ?? null, cidade: c.city ?? null, uf: c.state ?? null } } };
  }

  async function porEndereco(e: Endereco, dica?: { cidade?: string | null; uf?: string | null }): Promise<ResultadoGeo> {
    const q = new URLSearchParams({ format: 'jsonv2', limit: '1', countrycodes: 'br', addressdetails: '0' });
    if (e.logradouro?.trim()) {
      q.set('street', [e.numero?.trim(), e.logradouro.trim()].filter(Boolean).join(' '));
      if (e.cidade?.trim()) q.set('city', e.cidade.trim());
      if (e.uf?.trim()) q.set('state', e.uf.trim());
    } else if (e.texto?.trim()) {
      q.set('q', [e.texto.trim(), e.bairro, e.cidade ?? dica?.cidade, e.uf ?? dica?.uf].filter(Boolean).join(', '));
    } else return { falha: 'nao_achou' };
    let r = await json(`${nominatim}/search?${q}`, limiteNominatim);
    if (!r) return { falha: 'indisponivel' };
    if (r.status !== 200) return { falha: 'indisponivel' };
    let lista = Array.isArray(r.corpo) ? (r.corpo as { lat?: unknown; lon?: unknown }[]) : [];
    // Sem resultado estruturado: tenta o texto livre uma vez.
    if (!lista.length && e.logradouro?.trim()) {
      const texto = [`${e.logradouro}${e.numero ? ' ' + e.numero : ''}`, e.bairro, e.cidade, e.uf].filter(Boolean).join(', ');
      r = await json(`${nominatim}/search?${new URLSearchParams({ format: 'jsonv2', limit: '1', countrycodes: 'br', q: texto })}`, limiteNominatim);
      if (!r) return { falha: 'indisponivel' };
      if (r.status !== 200) return { falha: 'indisponivel' };
      lista = Array.isArray(r.corpo) ? (r.corpo as { lat?: unknown; lon?: unknown }[]) : [];
    }
    const p = lista[0];
    const lat = num(p?.lat), lon = num(p?.lon);
    if (lat === null || lon === null) return { falha: 'nao_achou' };
    return { achou: { lat, lon, origem: 'ENDERECO' } };
  }

  const coord = (pontos: { lat: number; lon: number }[]) => pontos.map((p) => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`).join(';');

  return {
    async geocodificar(e, dica) {
      if (desligado) return { falha: 'indisponivel' };
      const completo = !!e.logradouro?.trim() && !!e.cidade?.trim();
      // 1) CEP (BrasilAPI). 2) Com endereço completo, refina no Nominatim (precisão de endereço). 3) Reserva: Nominatim se o CEP não resolveu.
      const doCep: ResultadoGeo | null = cepValido(e.cep) ? await porCep(e.cep!) : null;
      if (doCep && 'achou' in doCep && !completo) return doCep;
      if (!completo && !e.texto?.trim()) return doCep ?? { falha: 'nao_achou' };
      const preciso = await porEndereco(e, dica);
      if ('achou' in preciso) return preciso;
      if (doCep && 'achou' in doCep) return doCep;
      const caiu = preciso.falha === 'indisponivel' || (!!doCep && 'falha' in doCep && doCep.falha === 'indisponivel');
      return { falha: caiu ? 'indisponivel' : 'nao_achou' };
    },
    async matriz(pontos) {
      if (desligado || pontos.length < 2) return null;
      const r = await json(`${osrm}/table/v1/driving/${coord(pontos)}?annotations=duration,distance`, limiteOsrm);
      const c = r?.corpo as { code?: string; durations?: (number | null)[][]; distances?: (number | null)[][] } | null | undefined;
      if (!r || r.status !== 200 || c?.code !== 'Ok' || !c.durations || !c.distances) return null;
      if (c.durations.some((l) => l.some((v) => v === null)) || c.distances.some((l) => l.some((v) => v === null))) return null;
      return { km: c.distances.map((l) => l.map((v) => Number(v) / 1000)), min: c.durations.map((l) => l.map((v) => Number(v) / 60)) };
    },
    async rota(pontos) {
      if (desligado || pontos.length < 2) return null;
      const r = await json(`${osrm}/route/v1/driving/${coord(pontos)}?overview=full&geometries=geojson&steps=false`, limiteOsrm);
      const c = r?.corpo as { code?: string; routes?: { legs?: { distance: number; duration: number }[]; geometry?: { coordinates?: [number, number][] } }[] } | null | undefined;
      const rt = c?.routes?.[0];
      if (!r || r.status !== 200 || c?.code !== 'Ok' || !rt?.legs) return null;
      return {
        trechos: rt.legs.map((l) => ({ km: l.distance / 1000, min: l.duration / 60 })),
        tracado: (rt.geometry?.coordinates ?? []).map(([lon, lat]) => [lat, lon] as [number, number]),
      };
    },
  };
}

let atual: Provedor | null = null;
/** Provedor em uso (nos testes é trocado por um de mentira, sem rede). */
export const provedor = (): Provedor => (atual ??= provedoresPadrao());
export const definirProvedor = (p: Provedor | null) => { atual = p; };

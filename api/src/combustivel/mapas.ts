/**
 * Distância de carro entre dois endereços pelo Google Maps (Routes API, computeRoutes).
 * A chave fica na variável de ambiente GOOGLE_MAPS_API_KEY (Easypanel), nunca no código nem no banco.
 * Sem trânsito (TRAFFIC_UNAWARE): é a opção mais barata e a distância não muda com o horário.
 */

export type ServicoMapas = { chave?: string; fetch?: typeof fetch };

export class ErroMapa extends Error {}

const URL_ROTAS = 'https://routes.googleapis.com/directions/v2:computeRoutes';

export async function metrosEntre(m: ServicoMapas, origem: string, destino: string): Promise<number> {
  if (!m.chave) throw new ErroMapa('Serviço de mapas não configurado: digite o km ou cadastre a chave do Google Maps.');
  const f = m.fetch ?? fetch;
  let r: Response;
  try {
    r = await f(URL_ROTAS, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Goog-Api-Key': m.chave,
        'X-Goog-FieldMask': 'routes.distanceMeters',
      },
      body: JSON.stringify({
        origin: { address: origem }, destination: { address: destino },
        travelMode: 'DRIVE', routingPreference: 'TRAFFIC_UNAWARE', languageCode: 'pt-BR', regionCode: 'BR', units: 'METRIC',
      }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new ErroMapa('Sem resposta do Google Maps (sem internet?). Tente de novo mais tarde ou digite o km.');
  }
  const corpo = await r.json().catch(() => ({})) as { routes?: { distanceMeters?: number }[]; error?: { message?: string; status?: string } };
  if (r.status === 401 || r.status === 403) throw new ErroMapa('O Google recusou a chave do mapa (confira a chave e se a "Routes API" está ativada).');
  if (r.status === 429) throw new ErroMapa('Limite de consultas do Google Maps atingido. Tente mais tarde ou digite o km.');
  if (!r.ok) throw new ErroMapa(`Google Maps respondeu com erro (${corpo.error?.status ?? r.status}).`);
  const rota = corpo.routes?.[0];
  // Mesmo lugar: o Google omite distanceMeters (vale 0).
  if (!rota) throw new ErroMapa('O mapa não achou caminho entre os endereços: confira o endereço ou digite o km.');
  return rota.distanceMeters ?? 0;
}

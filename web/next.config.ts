import type { NextConfig } from 'next';

const API_URL = process.env.API_URL ?? 'http://localhost:3333';

// Cabeçalhos de segurança básicos (não bloqueiam nada do que o sistema já faz).
const CABECALHOS_SEGURANCA = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=(self)' },
];

const config: NextConfig = {
  async headers() {
    return [{ source: '/:caminho*', headers: CABECALHOS_SEGURANCA }];
  },
  // O navegador fala só com o Next; /api/* é repassado para a API (mesma origem,
  // então o cookie de sessão httpOnly funciona sem CORS).
  async rewrites() {
    return [{ source: '/api/:caminho*', destination: `${API_URL}/api/:caminho*` }];
  },
};

export default config;

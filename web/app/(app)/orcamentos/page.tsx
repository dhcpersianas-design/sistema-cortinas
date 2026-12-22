import { Suspense } from 'react';
import { exigirUsuario } from '@/lib/sessao';
import { Orcamentos } from './orcamentos';

// A tela trabalha no navegador (lista, configurador e cálculo), para funcionar offline na obra.
export default async function PaginaOrcamentos() {
  const u = await exigirUsuario('orcamentos.proprios');
  return (
    <Suspense>
      <Orcamentos admin={u.perfil === 'ADMIN' || u.perfil === 'GERENTE'} verCusto={u.permissoes.includes('custos.ver')} podeEnviar={u.permissoes.includes('orcamentos.enviar')} podeWhatsapp={u.permissoes.includes('whatsapp.enviar')} podePdf={u.permissoes.includes('proposta.pdf')} podeLiberar={u.permissoes.includes('margem.liberar_vermelho')} podeCriarModelo={u.permissoes.includes('modelos.criar')} podeSinal={u.permissoes.includes('financeiro.gerenciar')} />
    </Suspense>
  );
}

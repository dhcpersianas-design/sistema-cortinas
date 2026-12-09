import { redirect } from 'next/navigation';
import { empresaAtual, exigirUsuario } from '@/lib/sessao';
import { BarraTopo } from '@/components/barra-topo';
import { AvisoFlutuante } from '@/components/aviso-flutuante';
import { BotaoSite } from '@/components/botao-site';
import { GuardaEmpresa } from '@/components/guarda-empresa';
import { AvisoChat } from '@/components/aviso-chat';
import { Presenca } from '@/components/presenca';
import { SemWhatsapp } from '@/components/sem-whatsapp';
import { cssDaEmpresa } from '@/lib/cores-empresa';

export default async function LayoutApp({ children }: { children: React.ReactNode }) {
  const u = await exigirUsuario();
  if (u.deveTrocarSenha) redirect('/trocar-senha');
  const { empresa, empresas } = await empresaAtual();
  if (!empresa) redirect('/login');
  return (
    <div className="min-h-dvh">
      {/* Cor do sistema desta empresa (muda sozinha ao trocar de empresa). */}
      <style dangerouslySetInnerHTML={{ __html: cssDaEmpresa(empresa) }} />
      <BarraTopo nome={u.nome} perfil={u.perfil} empresa={empresa} empresas={empresas} />
      <GuardaEmpresa lojaId={empresa.id} usuarioId={u.id} />
      <Presenca />
      {!u.permissoes.includes('whatsapp.enviar') && <SemWhatsapp />}
      <main className="mx-auto max-w-6xl px-4 pb-[calc(5rem+env(safe-area-inset-bottom))] pt-6 sm:px-6 sm:pt-8">{children}</main>
      <BotaoSite site={empresa.site} />
      <AvisoFlutuante />
      {u.permissoes.includes('chat.usar') && <AvisoChat />}
    </div>
  );
}

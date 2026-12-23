import { redirect } from 'next/navigation';
import { apiServidor, empresaAtual, exigirUsuario } from '@/lib/sessao';
import { AtalhosGlobais } from '@/components/atalhos-globais';
import { BarraTopo } from '@/components/barra-topo';
import { AvisoFlutuante } from '@/components/aviso-flutuante';
import { BotaoSite } from '@/components/botao-site';
import { AnimacoesGlobais } from '@/components/animacoes';
// import { BotaoMuse } from '@/components/botao-muse'; // desativado
import { GuardaEmpresa } from '@/components/guarda-empresa';
import { AvisoChat } from '@/components/aviso-chat';
import { SugestoesAoSalvar } from '@/components/logistica';
import { BuscaCatalogo } from '@/components/busca-catalogo';
import { Presenca } from '@/components/presenca';
import { SemWhatsapp } from '@/components/sem-whatsapp';
import { cssDaEmpresa } from '@/lib/cores-empresa';
import { EscopoOffline } from '@/components/escopo-offline';
import { PreparaOffline } from '@/components/prepara-offline';
import { MenuLateral } from '@/components/menu-lateral';
import { categoriasDaConta } from '@/lib/menu-categorias';
import { NOMES_PERFIL } from '@/lib/perfis';

export default async function LayoutApp({ children }: { children: React.ReactNode }) {
  const u = await exigirUsuario();
  if (u.deveTrocarSenha) redirect('/trocar-senha');
  const { empresa, empresas } = await empresaAtual();
  if (!empresa) redirect('/login');
  const { dados: atalhos } = await apiServidor<{ teclas: Record<string, string> }>('/api/atalhos');
  return (
    <div className="min-h-dvh lg:pl-[18rem]">
      {/* Cor do sistema desta empresa (muda sozinha ao trocar de empresa). */}
      <style dangerouslySetInnerHTML={{ __html: cssDaEmpresa(empresa) }} />
      {/* Presencial: dados do aparelho separados dos de outras contas (nada é apagado). */}
      <EscopoOffline escopo={u.perfil === 'PRESENCIAL' ? `presencial-${u.id}` : null} />
      <MenuLateral categorias={categoriasDaConta(u.permissoes)} empresa={empresa} nome={u.nome} rotuloPerfil={NOMES_PERFIL[u.perfil]} acessoTotal={u.perfil === 'ADMIN'} />
      <BarraTopo nome={u.nome} perfil={u.perfil} empresa={empresa} empresas={empresas}
        busca={{ clientes: u.permissoes.includes('clientes.ver'), orcamentos: u.permissoes.includes('orcamentos.proprios'), pedidos: u.permissoes.includes('pedidos.proprios') }} />
      <GuardaEmpresa lojaId={empresa.id} usuarioId={u.id} />
      <PreparaOffline />
      <Presenca />
      <AtalhosGlobais trocadas={atalhos?.teclas ?? {}} permissoes={u.permissoes} />
      {!u.permissoes.includes('whatsapp.enviar') && <SemWhatsapp />}
      <main className="mx-auto max-w-6xl px-4 pb-[calc(var(--barra-inferior)+var(--barra-extra,0px)+9rem+env(safe-area-inset-bottom))] lg:pb-[calc(5rem+env(safe-area-inset-bottom))] pt-6 sm:px-6 sm:pt-8">{children}</main>
      <BotaoSite site={empresa.site} instagram={empresa.instagram} />
      <AnimacoesGlobais />
      {/* Botão flutuante da Muse desativado (Gabriel, 13/12/2026). */}
      {/* {u.perfil === 'ADMIN' && <BotaoMuse empresa={empresa} />} */}
      {/* Busca rápida do catálogo (só leitura): para quem pode ver o catálogo. */}
      {u.permissoes.includes('catalogo.ver') && <BuscaCatalogo verCusto={u.permissoes.includes('custos.ver')} />}
      <AvisoFlutuante />
      {/* Logística por proximidade (0.0.123): sugestão de agrupar depois de salvar um compromisso. Só o Presidente. */}
      {u.perfil === 'ADMIN' && <SugestoesAoSalvar />}
      {u.permissoes.includes('chat.usar') && <AvisoChat />}
    </div>
  );
}

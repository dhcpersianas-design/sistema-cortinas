import { TelaMarca } from '@/components/tela-marca';
import { FormRedefinirSenha } from './form';

/** Tela pública: só o Presidente, com a chave de recuperação do Easypanel (RECUPERACAO_CHAVE). */
export default function RedefinirSenha() {
  return (
    <TelaMarca titulo="Redefinir senha" subtitulo="Somente para Presidentes. A senha volta para a padrão e será preciso trocá-la no próximo acesso.">
      <FormRedefinirSenha />
    </TelaMarca>
  );
}

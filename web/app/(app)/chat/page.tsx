import { apiServidor, exigirUsuario } from '@/lib/sessao';
import { Chat, type Conversas } from './chat';

export default async function PaginaChat() {
  await exigirUsuario('chat.usar');
  const { dados } = await apiServidor<Conversas>('/api/chat/conversas');
  return <Chat inicial={dados} />;
}

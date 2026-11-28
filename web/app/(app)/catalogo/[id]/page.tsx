import { exigirUsuario } from '@/lib/sessao';
import { EditorProduto } from './editor';

type Busca = { sku?: string; nome?: string; categoria?: string; unidade?: string };

export default async function PaginaProduto({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Busca> }) {
  await exigirUsuario('catalogo.editar');
  const { id } = await params;
  // Novo produto já preenchido (ex.: "Cadastrar" em Regras de instalação).
  const b = await searchParams;
  const inicial = id === 'novo' ? { sku: b.sku, nome: b.nome, categoriaId: b.categoria ? Number(b.categoria) : undefined, unidade: b.unidade } : undefined;
  return <EditorProduto id={id === 'novo' ? null : id} inicial={inicial} />;
}

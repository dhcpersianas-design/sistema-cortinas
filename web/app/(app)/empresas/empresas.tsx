'use client';
import { MULTIEMPRESA_ATIVA } from '@/lib/multiempresa';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Building2, ImagePlus, Palette, Sparkles, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/cliente';
import { pendenciasNoAparelho } from '@/lib/empresa-offline';
import { MarcaEmpresa } from '@/components/marca-empresa';
import { PADRAO_NOVA, PREDEFINIDAS, avisoContraste, cssDaEmpresa, hexValido, type CorModo } from '@/lib/cores-empresa';
import type { EmpresaAtual, EmpresaResumo } from '@/lib/sessao-tipos';
import { IconeApp } from './icone-app';
import { CabecalhoPagina, Pilulas, Numero, Vazio } from '@/components/pagina';

/**
 * Empresas (Gabriel, 06/12/2026). Cada empresa é totalmente independente: nome, CNPJ, contatos, site, logo,
 * catálogo, preços, modelos, clientes, orçamentos e financeiro. Criar uma empresa nova COPIA o cadastro da
 * empresa em uso (produtos, categorias e markup, preços de barra, modelos, fornecedores, mensagens rápidas,
 * parâmetros, taxas do cartão e plano de contas) como cadastro rápido; depois disso nada mais é compartilhado.
 */
const CAMPOS = [
  ['nome', 'Nome da empresa', 'text'], ['cnpj', 'CNPJ', 'text'], ['telefone', 'Telefone', 'tel'], ['email', 'E-mail', 'email'],
  ['instagram', 'Instagram', 'text'], ['site', 'Site (endereço do botão "Site")', 'text'], ['endereco', 'Endereço', 'text'],
] as const;
type Campo = (typeof CAMPOS)[number][0];
type Dados = Record<Campo, string>;
const vazio: Dados = { nome: '', cnpj: '', telefone: '', email: '', instagram: '', site: '', endereco: '' };
const deEmpresa = (e: EmpresaAtual): Dados => Object.fromEntries(CAMPOS.map(([k]) => [k, e[k] ?? ''])) as Dados;
const paraApi = (d: Dados) => Object.fromEntries(CAMPOS.map(([k]) => [k, d[k].trim() || null]));

function Formulario({ dados, mudar }: { dados: Dados; mudar: (k: Campo, v: string) => void }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {CAMPOS.map(([k, rotulo, tipo]) => (
        <div key={k} className={`flex flex-col gap-2 ${k === 'endereco' || k === 'nome' ? 'sm:col-span-2' : ''}`}>
          <Label htmlFor={`emp-${k}`}>{rotulo}</Label>
          <Input id={`emp-${k}`} type={tipo} value={dados[k]} onChange={(e) => mudar(k, e.target.value)} required={k === 'nome'} />
        </div>
      ))}
    </div>
  );
}

/** Prévia ao vivo: mini tela com as cores escolhidas, nos temas claro e escuro. */
function Previa({ modo, fundo, destaque }: { modo: CorModo; fundo: string; destaque: string }) {
  const css = cssDaEmpresa({ corModo: modo, corFundo: fundo, corDestaque: destaque }).replace(/:root/g, '.previa-cor').replace(/\.dark/g, '.previa-cor.dark');
  const ok = modo === 'DHC' || (hexValido(fundo) && hexValido(destaque));
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <style dangerouslySetInnerHTML={{ __html: ok ? css : '' }} />
      {['', 'dark'].map((t) => (
        <div key={t} className={`previa-cor ${t} rounded-xl border p-4`} style={{ background: 'var(--background)', color: 'var(--foreground)', borderColor: 'var(--border)' }}>
          <p className="mb-2 text-xs" style={{ color: 'var(--muted-foreground)' }}>Tema {t ? 'escuro' : 'claro'}</p>
          <p className="mb-2 text-base font-semibold" style={{ color: 'var(--primary)' }}>Título da tela</p>
          <div className="mb-3 rounded-lg border p-3 text-sm" style={{ background: 'var(--card)', borderColor: 'var(--border)' }}>Cartão com texto de exemplo</div>
          <span className="inline-block rounded-md px-3 py-1.5 text-sm font-medium" style={{ background: 'var(--primary)', color: 'var(--primary-foreground)' }}>Botão</span>
        </div>
      ))}
    </div>
  );
}

function ObsInternasPadrao({ empresa, aoSalvar, aviso }: { empresa: EmpresaAtual; aoSalvar: (e: EmpresaAtual) => void; aviso: (t: 'ok' | 'erro', s: string) => void }) {
  const [texto, setTexto] = useState(empresa.obsInternasPadrao ?? '');
  async function salvar() {
    try {
      const r = await api<{ empresa: EmpresaAtual }>('/api/empresa/obs-internas', { method: 'PUT', corpo: { texto } });
      aoSalvar(r.empresa); aviso('ok', 'Texto salvo. Já vem nas Observações internas dos orçamentos novos (os que já existem não mudam).');
    } catch (err) { aviso('erro', (err as Error).message); }
  }
  return (
    <Card>
      <CardHeader><CardTitle>Observações internas padrão dos orçamentos</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">Ex.: dados bancários para copiar e colar. Este texto já vem preenchido em todo orçamento novo desta empresa, dá para editar em cada orçamento e <strong>nunca vai no PDF</strong>, no link nem no WhatsApp. Orçamentos que já existem não mudam.</p>
        <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={8} maxLength={2000}
          className="w-full rounded-md border bg-background px-3 py-2 text-sm" aria-label="Observações internas padrão" />
        <div><Button type="button" onClick={salvar}>Salvar texto padrão</Button></div>
      </CardContent>
    </Card>
  );
}

function PagamentoPdf({ empresa, aoSalvar, aviso }: { empresa: EmpresaAtual; aoSalvar: (e: EmpresaAtual) => void; aviso: (t: 'ok' | 'erro', s: string) => void }) {
  // Chave PIX, nome e cidade do recebedor: sem uso desde que o QR PIX saiu do PDF (08/12/2026). Campos comentados; os valores já gravados são só repassados ao salvar.
  const chave = empresa.pixChave ?? '';
  const nome = empresa.pixNome ?? '';
  const cidade = empresa.pixCidade ?? '';
  const [tag, setTag] = useState(empresa.infinitepayTag ?? '');
  async function salvar() {
    try {
      const r = await api<{ empresa: EmpresaAtual }>('/api/empresa/pagamento', { method: 'PUT', corpo: { pixChave: chave, pixNome: nome, pixCidade: cidade, infinitepayTag: tag } });
      aoSalvar(r.empresa); aviso('ok', 'Dados de pagamento salvos. Valem para os PDFs novos desta empresa.');
    } catch (err) { aviso('erro', (err as Error).message); }
  }
  return (
    <Card>
      <CardHeader><CardTitle>Pagamento no PDF da proposta (PIX e cartão)</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">Com a InfiniteTag e a chave &quot;Oferecer link&quot; ligada no orçamento, mostra o link do cartão com o valor do orçamento. Sem preencher, o PDF sai como antes.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {/* <div className="flex flex-col gap-1.5"><Label>Chave PIX</Label><Input value={chave} onChange={(e) => setChave(e.target.value)} maxLength={140} placeholder="CNPJ, e-mail, telefone ou chave aleatória" /></div> */}
          <div className="flex flex-col gap-1.5"><Label>InfiniteTag (InfinitePay, sem o $)</Label><Input value={tag} onChange={(e) => setTag(e.target.value)} maxLength={60} /></div>
          {/* <div className="flex flex-col gap-1.5"><Label>Nome do recebedor (até 25 letras)</Label><Input value={nome} onChange={(e) => setNome(e.target.value)} maxLength={25} placeholder="Como está no banco" /></div> */}
          {/* <div className="flex flex-col gap-1.5"><Label>Cidade do recebedor (até 15 letras)</Label><Input value={cidade} onChange={(e) => setCidade(e.target.value)} maxLength={15} /></div> */}
        </div>
        <div><Button type="button" onClick={salvar}>Salvar dados de pagamento</Button></div>
      </CardContent>
    </Card>
  );
}

function MuseBotao({ empresa, aoSalvar, aviso }: { empresa: EmpresaAtual; aoSalvar: (e: EmpresaAtual) => void; aviso: (t: 'ok' | 'erro', s: string) => void }) {
  const [url, setUrl] = useState(empresa.museUrl ?? '');
  const arquivo = useRef<HTMLInputElement>(null);
  const roteador = useRouter();
  async function salvarLink() {
    try {
      const r = await api<{ empresa: EmpresaAtual }>('/api/empresa/muse', { method: 'PUT', corpo: { url } });
      aoSalvar(r.empresa); setUrl(r.empresa.museUrl ?? ''); aviso('ok', 'Link da Muse salvo.'); roteador.refresh();
    } catch (err) { aviso('erro', (err as Error).message); }
  }
  function enviarFoto(f: File | undefined) {
    if (!f) return;
    if (!/^image\/(png|jpeg)$/.test(f.type)) return aviso('erro', 'Use uma imagem PNG ou JPG.');
    if (f.size > 2_000_000) return aviso('erro', 'A imagem passa de 2 MB. Use uma menor.');
    const leitor = new FileReader();
    leitor.onload = async () => {
      try {
        const base64 = String(leitor.result).split(',')[1] ?? '';
        const r = await api<{ empresa: EmpresaAtual }>('/api/empresa/muse-foto', { method: 'PUT', corpo: { dados: base64 } });
        aoSalvar(r.empresa); aviso('ok', 'Foto do agente salva.'); roteador.refresh();
      } catch (err) { aviso('erro', (err as Error).message); }
    };
    leitor.readAsDataURL(f);
    if (arquivo.current) arquivo.current.value = '';
  }
  async function tirarFoto() {
    try {
      const r = await api<{ empresa: EmpresaAtual }>('/api/empresa/muse-foto', { method: 'DELETE' });
      aoSalvar(r.empresa); aviso('ok', 'Foto removida. O botão volta ao ícone padrão.'); roteador.refresh();
    } catch (err) { aviso('erro', (err as Error).message); }
  }
  return (
    <Card>
      <CardHeader><CardTitle>Botão da Muse</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">Botão redondo no canto inferior direito, acima do chat, que abre a Muse em outra aba. Só o Presidente vê. A foto e o link são só desta empresa.</p>
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex size-14 items-center justify-center overflow-hidden rounded-full border bg-primary text-primary-foreground">
            {empresa.temMuseFoto
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={`/api/empresa/muse-foto?v=${encodeURIComponent(empresa.museFotoVersao ?? '')}`} alt="Foto do agente" className="size-full object-cover" />
              : <Sparkles className="size-6" aria-hidden />}
          </div>
          <input ref={arquivo} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => enviarFoto(e.target.files?.[0])} />
          <Button type="button" variant="outline" onClick={() => arquivo.current?.click()}><ImagePlus className="mr-2 size-4" aria-hidden /> {empresa.temMuseFoto ? 'Trocar foto' : 'Enviar foto do agente'}</Button>
          {empresa.temMuseFoto && <Button type="button" variant="ghost" onClick={tirarFoto}><Trash2 className="mr-2 size-4" aria-hidden /> Remover foto</Button>}
          <p className="text-xs text-muted-foreground">PNG ou JPG, até 2 MB. Imagem quadrada fica melhor (aparece em círculo).</p>
        </div>
        <div className="flex flex-col gap-1.5 sm:max-w-md">
          <Label htmlFor="muse-url">Link da Muse</Label>
          <Input id="muse-url" value={url} onChange={(e) => setUrl(e.target.value)} maxLength={300} placeholder="https://muse.ai/" />
          <p className="text-xs text-muted-foreground">Vazio = https://muse.ai/. No celular o mesmo link abre no navegador (ou no app, se o aparelho associar o endereço a ele).</p>
        </div>
        <div><Button type="button" onClick={salvarLink}>Salvar link</Button></div>
      </CardContent>
    </Card>
  );
}

function CoresSistema({ empresa, aoSalvar, aviso }: { empresa: EmpresaAtual; aoSalvar: (e: EmpresaAtual) => void; aviso: (t: 'ok' | 'erro', s: string) => void }) {
  const [modo, setModo] = useState<CorModo>(empresa.corModo);
  const [fundo, setFundo] = useState(empresa.corFundo);
  const [destaque, setDestaque] = useState(empresa.corDestaque);
  const alerta = avisoContraste(fundo, destaque);
  async function salvar() {
    try {
      const r = await api<{ empresa: EmpresaAtual }>('/api/empresa/cor', { method: 'PUT', corpo: { modo, fundo, destaque } });
      aoSalvar(r.empresa); aviso('ok', 'Cores salvas. Já valem para esta empresa (administrador e vendedores). Se alguém estiver com a tela aberta, ela muda ao atualizar.');
      window.location.reload();
    } catch (err) { aviso('erro', (err as Error).message); }
  }
  const escolher = (m: CorModo, f: string, d: string) => { setModo(m); setFundo(f); setDestaque(d); };
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2"><Palette className="size-5" aria-hidden /> Cores do sistema desta empresa</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">Ajuda a não confundir uma empresa com a outra. A cor muda sozinha quando você troca de empresa e vale também para os vendedores dela. Funciona nos temas claro e escuro.</p>
        <div className="flex flex-wrap gap-2">
          {PREDEFINIDAS.map((p) => (
            <button key={p.nome} type="button" onClick={() => escolher(p.modo, p.fundo, p.destaque)}
              className="flex min-h-10 items-center gap-2 rounded-full border px-3 py-1.5 text-sm hover:bg-muted">
              <span className="size-4 rounded-full border" style={{ background: p.fundo }} /><span className="-ml-3 size-4 rounded-full border" style={{ background: p.destaque }} />
              {p.nome}
            </button>
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {([['Cor de fundo das telas', fundo, setFundo], ['Cor de destaque (botões e títulos)', destaque, setDestaque]] as const).map(([rotulo, valor, set]) => (
            <div key={rotulo} className="flex flex-col gap-2">
              <Label>{rotulo}</Label>
              <div className="flex items-center gap-2">
                <input type="color" aria-label={rotulo} value={hexValido(valor) ? valor : '#ffffff'} onChange={(e) => { setModo('PERSONALIZADA'); set(e.target.value); }} className="h-10 w-14 cursor-pointer rounded border bg-transparent p-1" />
                <Input value={valor} onChange={(e) => { setModo('PERSONALIZADA'); set(e.target.value.trim().toLowerCase()); }} maxLength={7} className="w-32 font-mono" />
              </div>
            </div>
          ))}
        </div>
        {modo === 'DHC' && <p className="text-xs text-muted-foreground">Visual original da DHC (areia e laranja). Mexer nas cores acima passa para cores personalizadas.</p>}
        {alerta && <p className="text-sm text-destructive">{alerta}</p>}
        <Previa modo={modo} fundo={fundo} destaque={destaque} />
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={modo === 'PERSONALIZADA' && !(hexValido(fundo) && hexValido(destaque))} onClick={salvar}>Salvar cores</Button>
          <Button type="button" variant="outline" onClick={() => escolher('PERSONALIZADA', PADRAO_NOVA.corFundo, PADRAO_NOVA.corDestaque)}>Voltar para branco e cinza escuro</Button>
        </div>
      </CardContent>
    </Card>
  );
}

export function Empresas({ atual, todas }: { atual: EmpresaAtual; todas: EmpresaResumo[] }) {
  const [empresa, setEmpresa] = useState(atual);
  const [dados, setDados] = useState<Dados>(deEmpresa(atual));
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const [nova, setNova] = useState<Dados>(vazio);
  const [codigoNova, setCodigoNova] = useState('');
  const [criada, setCriada] = useState<{ id: string; nome: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const arquivo = useRef<HTMLInputElement>(null);
  const roteador = useRouter();
  const aviso = (tipo: 'ok' | 'erro', texto: string) => setMsg({ tipo, texto });

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      const r = await api<{ empresa: EmpresaAtual }>('/api/empresa', { method: 'PUT', corpo: paraApi(dados) });
      setEmpresa(r.empresa); setDados(deEmpresa(r.empresa)); aviso('ok', 'Dados da empresa salvos.');
      roteador.refresh(); // atualiza topo, seletor e saudação com o nome novo
    } catch (err) { aviso('erro', (err as Error).message); }
  }

  function enviarLogo(f: File | undefined) {
    if (!f) return;
    setMsg(null);
    if (!/^image\/(png|jpeg)$/.test(f.type)) return aviso('erro', 'Use uma imagem PNG ou JPG.');
    if (f.size > 2_000_000) return aviso('erro', 'A imagem passa de 2 MB. Use uma menor.');
    const leitor = new FileReader();
    leitor.onload = async () => {
      try {
        const base64 = String(leitor.result).split(',')[1] ?? '';
        const r = await api<{ empresa: EmpresaAtual }>('/api/empresa/logo', { method: 'PUT', corpo: { dados: base64 } });
        setEmpresa(r.empresa); aviso('ok', 'Logo salvo. Ele aparece no topo e na proposta em PDF desta empresa.');
        roteador.refresh();
      } catch (err) { aviso('erro', (err as Error).message); }
    };
    leitor.readAsDataURL(f);
    if (arquivo.current) arquivo.current.value = '';
  }

  async function tirarLogo() {
    setMsg(null);
    try {
      const r = await api<{ empresa: EmpresaAtual }>('/api/empresa/logo', { method: 'DELETE' });
      setEmpresa(r.empresa); aviso('ok', 'Logo removido.');
      roteador.refresh();
    } catch (err) { aviso('erro', (err as Error).message); }
  }

  async function criar(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null); setOcupado(true);
    try {
      const r = await api<{ id: string; empresa: EmpresaAtual; resumo: Record<string, number> }>('/api/empresas', { method: 'POST', corpo: { ...paraApi(nova), codigoNumeracao: codigoNova.trim() || null } });
      setCriada({ id: r.id, nome: r.empresa.nome });
      aviso('ok', `Empresa "${r.empresa.nome}" criada com ${r.resumo['produtos']} produtos, ${r.resumo['categorias']} categorias, ${r.resumo['modelosCortina']} modelos de cortina e ${r.resumo['modelosPersiana']} de persiana. Daqui em diante ela é independente.`);
      setNova(vazio); setCodigoNova('');
      roteador.refresh(); // a empresa nova entra no seletor do topo
    } catch (err) { aviso('erro', (err as Error).message); }
    setOcupado(false);
  }

  async function trocarPara(id: string) {
    setMsg(null);
    try {
      const n = await pendenciasNoAparelho();
      if (n > 0) throw new Error(`Há ${n} item(ns) feito(s) sem internet que ainda não foram enviados. Conecte-se e deixe enviar antes de trocar de empresa.`);
      await api('/api/auth/empresa', { method: 'POST', corpo: { lojaId: id } });
      window.location.assign('/');
    } catch (err) { aviso('erro', (err as Error).message); }
  }

  return (
    <div className="flex flex-col gap-6">
      <CabecalhoPagina titulo={<span className="flex items-center gap-2"><Building2 className="size-6" aria-hidden /> Empresas</span>} descricao="Dados, cores e pagamento de cada empresa" />
      {msg && <p role={msg.tipo === 'erro' ? 'alert' : 'status'} className={`text-sm ${msg.tipo === 'erro' ? 'text-destructive' : 'text-primary'}`}>{msg.texto}</p>}

      <Card>
        <CardHeader><CardTitle>Empresa em uso: {empresa.nome}</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-5">
          <p className="text-sm text-muted-foreground">Numeração dos documentos: {empresa.codigoNumeracao ? `ORC-${empresa.codigoNumeracao}.1, ORC-${empresa.codigoNumeracao}.2...` : 'formato original (ORC-ano-0001...)'}</p>
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex h-14 min-w-32 items-center rounded-lg border bg-muted/40 px-3"><MarcaEmpresa empresa={empresa} /></div>
            <input ref={arquivo} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => enviarLogo(e.target.files?.[0])} />
            <Button type="button" variant="outline" onClick={() => arquivo.current?.click()}><ImagePlus className="mr-2 size-4" aria-hidden /> {empresa.temLogo ? 'Trocar logo' : 'Enviar logo'}</Button>
            {empresa.temLogo && <Button type="button" variant="ghost" onClick={tirarLogo}><Trash2 className="mr-2 size-4" aria-hidden /> Remover logo</Button>}
            <p className="text-xs text-muted-foreground">PNG ou JPG, até 2 MB. Fundo transparente fica melhor. Tamanho ideal para o PDF Premium: 900 × 300 px (horizontal) ou 400 × 400 px (símbolo quadrado). O logo é só desta empresa.</p>
          </div>
          <form onSubmit={salvar} className="flex flex-col gap-4">
            <Formulario dados={dados} mudar={(k, v) => setDados((d) => ({ ...d, [k]: v }))} />
            <div><Button type="submit">Salvar dados da empresa</Button></div>
          </form>
        </CardContent>
      </Card>

      <IconeApp />

      <ObsInternasPadrao key={`obs-${empresa.id}`} empresa={empresa} aoSalvar={setEmpresa} aviso={aviso} />
      <PagamentoPdf key={`pg-${empresa.id}`} empresa={empresa} aoSalvar={setEmpresa} aviso={aviso} />

      {/* Botão da Muse desativado (Gabriel, 13/12/2026): card escondido, sem mexer no banco. */}
      {/* <MuseBotao key={`muse-${empresa.id}`} empresa={empresa} aoSalvar={setEmpresa} aviso={aviso} /> */}

      <CoresSistema key={empresa.id} empresa={empresa} aoSalvar={setEmpresa} aviso={aviso} />

      {MULTIEMPRESA_ATIVA && todas.length > 1 && (
        <Card>
          <CardHeader><CardTitle>Trocar de empresa</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-2">
            {todas.map((t) => (
              <div key={t.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="font-medium">{t.nome}{t.id === empresa.id && <span className="ml-2 text-muted-foreground">(em uso)</span>}</span>
                {t.id !== empresa.id && <Button size="sm" variant="outline" className="max-sm:h-10" onClick={() => trocarPara(t.id)}>Usar esta empresa</Button>}
              </div>
            ))}
            <p className="text-xs text-muted-foreground">Também dá para trocar pelo seletor no topo da tela.</p>
          </CardContent>
        </Card>
      )}

      {MULTIEMPRESA_ATIVA && (
      <Card>
        <CardHeader><CardTitle>Criar empresa nova</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            Copia o cadastro de <strong>{empresa.nome}</strong> (produtos, categorias e markup, preços de barra, modelos de cortina e persiana,
            fornecedores, mensagens rápidas, parâmetros, taxas do cartão e plano de contas) só para você não começar do zero. Depois da cópia as
            duas empresas são totalmente separadas: mudar preço, nome de produto ou qualquer cadastro em uma <strong>não</strong> muda a outra.
            Clientes, orçamentos, pedidos, agenda e financeiro não são copiados (o financeiro começa zerado).
          </p>
          <form onSubmit={criar} className="flex flex-col gap-4">
            <Formulario dados={nova} mudar={(k, v) => setNova((d) => ({ ...d, [k]: v }))} />
            <div className="flex flex-col gap-2 sm:max-w-xs">
              <Label htmlFor="emp-codigo-num">Código da numeração (opcional)</Label>
              <Input id="emp-codigo-num" value={codigoNova} onChange={(e) => setCodigoNova(e.target.value)} maxLength={12} placeholder="ex.: 062006" />
              <p className="text-xs text-muted-foreground">Os orçamentos desta empresa ficam ORC-código.1, ORC-código.2... (pedido, medição e ordem de compra também, cada um começando em 1). Vazio = gerado sozinho.</p>
            </div>
            <div><Button type="submit" disabled={ocupado}>{ocupado ? 'Criando e copiando…' : 'Criar empresa e copiar o cadastro'}</Button></div>
          </form>
          {criada && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/40 p-3 text-sm">
              <span>Para cadastrar vendedores, logo e ajustes de {criada.nome}, passe a usar a empresa nova.</span>
              <Button size="sm" onClick={() => trocarPara(criada.id)}>Usar {criada.nome} agora</Button>
            </div>
          )}
        </CardContent>
      </Card>
      )}
    </div>
  );
}

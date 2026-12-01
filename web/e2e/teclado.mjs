// Teste de interface (navegador real) do uso pelo teclado. Uso: node e2e/teclado.mjs [pasta-de-prints]
// Precisa do sistema no ar em http://localhost:3000 e de um ADMIN (ver README).
import { chromium, devices } from 'playwright';
import { mkdirSync } from 'node:fs';

const BASE = process.env.BASE ?? 'http://localhost:3000';
const EMAIL = process.env.E2E_EMAIL ?? 'admin@teste.com';
const SENHA = process.env.E2E_SENHA ?? 'Teste1234x';
const PRINTS = process.argv[2];
if (PRINTS) mkdirSync(PRINTS, { recursive: true });
let falhas = 0;
const ok = (c, m) => { console.log(`${c ? 'OK  ' : 'FALHA'} ${m}`); if (!c) falhas++; };

async function entrar(page) {
  await page.goto(`${BASE}/login`);
  await page.fill('#email', EMAIL);
  await page.fill('#senha', process.env.E2E_SENHA_PROVISORIA ?? SENHA);
  await page.keyboard.press('Enter');
  await page.waitForLoadState('networkidle');
  if (page.url().includes('trocar-senha')) {
    await page.fill('#senhaAtual', process.env.E2E_SENHA_PROVISORIA);
    await page.fill('#novaSenha', SENHA); await page.fill('#confirmacao', SENHA);
    await page.keyboard.press('Enter'); await page.waitForLoadState('networkidle');
  }
}
const foco = (page) => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName);
const shot = async (page, nome) => { if (PRINTS) await page.screenshot({ path: `${PRINTS}/${nome}.png` }); };

const browser = await chromium.launch();
try {
  // ---------- COMPUTADOR ----------
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await entrar(page);

  // Modelo de cortina: "+ Acessório" abre o seletor com o cursor na busca
  await page.goto(`${BASE}/catalogo/modelos`);
  await page.getByRole('button', { name: 'Novo modelo' }).click();
  await page.getByRole('button', { name: '+ Acessório' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor();
  ok(await foco(page) === 'Buscar pelo nome ou código', '+ Acessório abre a janela com o cursor na busca');
  ok(await dlg.getByRole('button', { name: /Voltar/ }).isVisible(), 'pastas continuam visíveis junto da busca');
  await shot(page, 'pc-1-acessorio-aberto');

  // digitar → 1º resultado destacado → ↓ → Enter escolhe
  await page.keyboard.type('a');
  const itens = dlg.locator('[data-teclado-item]');
  await itens.first().waitFor();
  const n = await itens.count();
  ok(n > 1, `busca "a" achou ${n} produtos`);
  ok(await itens.nth(0).getAttribute('data-teclado-ativo') !== null, '1º resultado já destacado');
  await page.keyboard.press('ArrowDown');
  ok(await itens.nth(1).getAttribute('data-teclado-ativo') !== null, '↓ move o destaque');
  await shot(page, 'pc-2-busca-seta');
  await page.keyboard.press('ArrowUp');
  const alvo = (await itens.nth(0).innerText()).split('\n')[0];
  await page.keyboard.press('Enter');
  await dlg.waitFor({ state: 'hidden' });
  const botaoAcess = page.locator('#m-acess-0');
  ok((await botaoAcess.innerText()).includes(alvo), `Enter escolheu "${alvo}"`);
  ok(await foco(page) !== 'BODY', 'cursor volta para o campo depois de escolher');
  await shot(page, 'pc-3-escolhido');

  // Esc fecha
  await page.getByRole('button', { name: '+ Acessório' }).first().click();
  await dlg.waitFor();
  await page.keyboard.press('Escape');
  await dlg.waitFor({ state: 'hidden' });
  ok(true, 'Esc fecha a janela');

  // campo focado: digitar uma letra abre o seletor já buscando
  await page.locator('#m-acess-0').focus();
  await page.keyboard.type('d');
  await dlg.waitFor();
  ok((await dlg.getByLabel('Buscar pelo nome ou código').inputValue()) === 'd', 'letra digitada no campo abre o seletor já buscando');
  await page.keyboard.press('Escape');

  // pasta aberta com o mouse: cursor continua na busca
  await page.locator('#m-acess-0').click();
  await dlg.waitFor();
  // abre na pasta do produto escolhido: sobe até a raiz com Voltar e entra numa pasta
  const pasta = dlg.locator('li button').filter({ has: page.locator('svg.lucide-folder') });
  for (let i = 0; i < 4 && await pasta.count() === 0; i++) await dlg.getByRole('button', { name: /Voltar/ }).click();
  await pasta.first().click();
  ok(await foco(page) === 'Buscar pelo nome ou código', 'depois de abrir uma pasta o cursor segue na busca');
  await page.keyboard.press('Escape');

  // Modelo de persiana: "+ Item"
  await page.goto(`${BASE}/catalogo/modelos-persiana`);
  await page.getByRole('button', { name: /Novo modelo/ }).click();
  await page.getByRole('button', { name: '+ Item' }).click();
  await dlg.waitFor();
  ok(await foco(page) === 'Buscar pelo nome ou código', '+ Item (persiana) abre com o cursor na busca');
  await page.keyboard.press('Escape');

  // Clientes: cursor na busca; Enter abre o 1º
  await page.goto(`${BASE}/clientes`); await page.waitForLoadState('networkidle'); await page.waitForTimeout(600);
  ok(await foco(page) === 'Buscar clientes', 'Clientes: cursor já na busca');
  // Catálogo
  await page.goto(`${BASE}/catalogo`); await page.waitForLoadState('networkidle'); await page.waitForTimeout(600);
  ok(await foco(page) === 'Buscar produtos', 'Catálogo: cursor já na busca');
  await page.keyboard.type('tec');
  await page.waitForTimeout(300);
  ok(await page.locator('tr[data-teclado-ativo]').count() === 1, 'Catálogo: 1ª linha destacada ao digitar');
  await page.keyboard.press('ArrowDown');
  await shot(page, 'pc-4-catalogo-seta');
  // Orçamentos: novo orçamento → escolher cliente pelo teclado
  await page.goto(`${BASE}/orcamentos`); await page.waitForLoadState('networkidle'); await page.waitForTimeout(600);
  ok(await foco(page) === 'Buscar orçamentos', 'Orçamentos: cursor já na busca');
  // Novo orçamento: cursor na busca de cliente (não na da lista) e Esc cancela
  await page.getByRole('button', { name: /Novo orçamento/ }).click();
  await page.waitForTimeout(400);
  ok(await foco(page) === 'Buscar cliente', 'Novo orçamento: cursor já na busca de cliente');
  await shot(page, 'pc-5-novo-orcamento-cliente');
  await page.keyboard.press('Escape');
  ok(await page.getByText('Para qual cliente?').count() === 0, 'Esc cancela a escolha de cliente');
  // tema escuro
  await page.goto(`${BASE}/catalogo/modelos`); await page.waitForLoadState('networkidle');
  await page.evaluate(() => { document.documentElement.classList.add('dark'); document.documentElement.dataset.tema = 'escuro'; });
  await page.getByRole('button', { name: 'Novo modelo' }).click();
  await page.getByRole('button', { name: '+ Acessório' }).first().click();
  await dlg.waitFor(); await page.keyboard.type('desliz');
  await page.waitForTimeout(300); await page.keyboard.press('ArrowDown');
  await shot(page, 'pc-6-escuro-busca-seta');
  await ctx.close();

  // ---------- iPHONE ----------
  const iph = await browser.newContext({ ...devices['iPhone 13'] });
  const m = await iph.newPage();
  await entrar(m);
  await m.goto(`${BASE}/catalogo/modelos`);
  await m.getByRole('button', { name: 'Novo modelo' }).click();
  await m.getByRole('button', { name: '+ Acessório' }).first().click();
  await m.getByRole('dialog').waitFor();
  const f = await foco(m);
  ok(f !== 'Buscar pelo nome ou código', 'iPhone: teclado NÃO abre sozinho (pastas ficam visíveis)');
  await shot(m, 'iphone-1-acessorio-aberto');
  await m.getByLabel('Buscar pelo nome ou código').fill('a');
  await shot(m, 'iphone-2-busca');
  ok(await m.locator('[data-teclado-item]').first().isVisible(), 'iPhone: busca por toque continua funcionando');
  await m.getByRole('dialog').locator('[data-teclado-item]').first().click();
  await m.getByRole('dialog').waitFor({ state: 'hidden' });
  ok(true, 'iPhone: toque escolhe o produto');
  await iph.close();
} finally { await browser.close(); }
console.log(falhas ? `\n${falhas} FALHA(S)` : '\nTudo certo.');
process.exit(falhas ? 1 : 0);

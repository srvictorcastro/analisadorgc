const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../..');
const output = path.join(root, 'outputs', 'gc-browser');
const profile = path.join(output, 'profile');
const captures = path.join(output, 'captures');
const lobbyUrl = 'https://gamersclub.com.br/lobby';
const command = process.argv[2] || 'doctor';

function safeUrl(value) {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch { return '(URL indisponível)'; }
}

async function browserContext(headless) {
  fs.mkdirSync(profile, { recursive: true });
  return chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless, viewport: { width: 1600, height: 900 },
    locale: 'pt-BR', timezoneId: 'America/Sao_Paulo',
    args: ['--no-first-run']
  });
}

async function doctor() {
  const browserPath = chromium.executablePath();
  console.log(JSON.stringify({ node: process.version, playwright: require('playwright/package.json').version,
    chromiumInstalled: fs.existsSync(browserPath), profile, captures }, null, 2));
  if (!fs.existsSync(browserPath)) process.exitCode = 1;
}

async function login() {
  const context = await browserContext(false);
  const page = context.pages()[0] || await context.newPage();
  await page.goto(lobbyUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
  console.log('Faça login na janela do Chromium. Depois volte a este terminal e pressione Enter para salvar o perfil local.');
  const input = readline.createInterface({ input: process.stdin, output: process.stdout });
  await new Promise(resolve => input.question('', resolve));
  input.close();
  console.log(`Página atual: ${safeUrl(page.url())}`);
  await context.close();
}

async function capture() {
  fs.mkdirSync(captures, { recursive: true });
  const context = await browserContext(true);
  try {
    const page = context.pages()[0] || await context.newPage();
    await page.goto(lobbyUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.locator('[id^="roomCardWrapper-"]').first().waitFor({ timeout: 30000 }).catch(() => {});
    const cards = page.locator('[id^="roomCardWrapper-"]');
    const count = await cards.count();
    if (!count) {
      console.error(`Nenhum card carregado em ${safeUrl(page.url())}. Execute npm run login primeiro.`);
      process.exitCode = 2;
      return;
    }
    await page.screenshot({ path: path.join(captures, 'lobby.png') });
    await page.screenshot({ path: path.join(captures, 'lobby-completa.png'), fullPage: true });
    const summary = { capturedAt: new Date().toISOString(), page: safeUrl(page.url()), title: await page.title(),
      visibleCards: count, cards: [] };
    for (let index = 0; index < Math.min(count, 8); index++) {
      const card = cards.nth(index);
      const info = await card.evaluate(element => ({
        id: element.id,
        title: element.querySelector('.CardHeader__title, .LobbyRoom__title')?.textContent?.trim() || null,
        players: [...element.querySelectorAll('a.LobbyPlayerVertical[href]')].map(player => ({
          href: player.getAttribute('href'), nickname: player.querySelector('img[alt]')?.getAttribute('alt') || null,
          levelText: player.children[1]?.textContent?.trim() || null,
          kdText: player.querySelector('[data-gc-player-kd]')?.shadowRoot?.querySelector('b')?.textContent?.trim() || null
        }))
      }));
      summary.cards.push(info);
      if (index < 3) {
        await card.screenshot({ path: path.join(captures, `card-${index + 1}.png`) }).catch(() => {});
        const markup = await card.evaluate(element => {
          const clone = element.cloneNode(true);
          clone.querySelectorAll('script, input, textarea, [data-props]').forEach(node => node.remove());
          clone.querySelectorAll('*').forEach(node => {
            for (const attr of [...node.attributes]) {
              if (/token|cookie|authorization|email|^on/i.test(attr.name)) node.removeAttribute(attr.name);
            }
          });
          return clone.outerHTML;
        });
        fs.writeFileSync(path.join(captures, `card-${index + 1}.html`), markup, 'utf8');
      }
    }
    fs.writeFileSync(path.join(captures, 'resumo.json'), JSON.stringify(summary, null, 2), 'utf8');
    console.log(`Captura salva em ${captures}: ${count} cards visíveis, ${summary.cards.length} resumidos.`);
  } finally { await context.close(); }
}

({ doctor, login, capture }[command] || doctor)().catch(error => {
  console.error(`${command}: ${error.message}`);
  process.exitCode = 1;
});

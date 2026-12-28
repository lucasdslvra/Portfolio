import { devices, expect, test, type Page } from '@playwright/test';

const cornerList = 'ol[aria-label="Les virages du tour"]';

// Les feux de départ se jouent à chaque chargement : on les coupe
// pour que l'overlay ne gêne pas les interactions des autres tests.
test.beforeEach(async ({ page }, testInfo) => {
  if (testInfo.titlePath.includes('Feux de départ')) return;
  await page.addInitScript(() => sessionStorage.setItem('ld-intro', 'off'));
});

/** Ouvre l'accueil et attend la scène 3D. */
async function openHome(page: Page) {
  await page.goto('/');
  await expect(page.locator('[data-state="ready"]')).toHaveCount(1, { timeout: 20_000 });
}

test.describe('Feux de départ', () => {
  test('se jouent à chaque chargement, pas en changeant de section', async ({ page }) => {
    await page.goto('/');
    const root = page.locator('html');
    await expect(root).toHaveAttribute('data-intro', '');
    await expect(root).not.toHaveAttribute('data-intro', /.*/, { timeout: 9000 });

    await page.locator('header').getByRole('link', { name: 'Contact' }).click();
    await expect(page).toHaveURL(/\/#contact$/);
    await expect(root).not.toHaveAttribute('data-intro', /.*/);

    // Rafraîchissement : les feux reviennent.
    await page.reload();
    await expect(root).toHaveAttribute('data-intro', '');
  });

  test("attendent que la scène 3D de l'accueil soit prête", async ({ page }) => {
    test.setTimeout(60_000);
    // L'extinction ne dure qu'un instant : on note l'état de la scène au moment même où elle arrive.
    await page.addInitScript(() => {
      new MutationObserver(() => {
        const root = document.documentElement;
        if (root?.dataset.intro === 'go') root.dataset.stateAtGo ??= document.querySelector<HTMLElement>('[data-state]')?.dataset.state ?? '';
      }).observe(document, { attributeFilter: ['data-intro'], subtree: true });
    });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-state-at-go', 'ready', { timeout: 30_000 });

    // La voiture est arrivée et le premier clip se charge déjà.
    const loaded = await page.evaluate(() => performance.getEntriesByType('resource').map(({ name }) => new URL(name).pathname));
    expect(loaded).toEqual(expect.arrayContaining([expect.stringMatching(/^\/3d\/car.*\.bin$/), expect.stringMatching(/^\/clips\/01-/)]));
  });

  test('un clic passe l’intro, même avant que la page ait fini de démarrer', async ({ page }) => {
    // Le code de la page est retardé : le clic arrive avant lui.
    await page.route('**/_next/static/chunks/**', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.continue();
    });
    await page.goto('/', { waitUntil: 'commit' });
    await expect(page.locator('html')).toHaveAttribute('data-intro', '');
    await page.mouse.click(10, 10);
    await expect(page.locator('html')).toHaveAttribute('data-intro', 'skip', { timeout: 500 });
    await expect(page.locator('html')).not.toHaveAttribute('data-intro', /.*/, { timeout: 10_000 });
  });
});

test.describe('Accueil', () => {
  test('la liste des virages se parcourt au clavier et mène au projet', async ({ page }) => {
    await openHome(page);
    const rows = page.locator(`${cornerList} a`);
    await expect(rows).toHaveCount(8);

    await rows.first().focus();
    await page.keyboard.press('Tab');
    await expect(rows.nth(1)).toBeFocused();
    await expect(rows.nth(1)).toHaveAttribute('data-selected', 'true');
    await expect(rows.first()).toHaveAttribute('data-selected', 'false');

    // Entrée : la caméra vole jusqu'au virage, dans la même page.
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/#lactiscan$/);
    await expect(page.locator('#lactiscan')).toBeFocused();
    await expect(page.getByRole('heading', { level: 2, name: 'Lactiscan' })).toBeInViewport();
  });

  test('la voiture file au projet survolé, puis le projet mis en avant suit la voiture', async ({ page }) => {
    // Petite fenêtre pour aller plus vite sans carte graphique, mais assez haute pour voir la liste sans défiler.
    await page.setViewportSize({ width: 860, height: 700 });
    await openHome(page);
    const rows = page.locator(`${cornerList} a`);
    const stage = rows.filter({ hasText: 'Stage Agence Élixir' });
    const linux = rows.filter({ hasText: 'Custom Linux' });
    await expect(rows.first()).toHaveAttribute('data-selected', 'true');

    await stage.hover();
    await expect(stage).toHaveAttribute('data-selected', 'true');
    await page.mouse.move(700, 200);
    // Quelques pixels de défilement ne l'arrêtent pas : le visiteur est toujours sur la carte.
    await page.evaluate(() => window.scrollTo(0, 5));
    // La voiture repart du Lycée : quelques secondes plus tard, elle entre dans le virage suivant.
    await expect(linux).toHaveAttribute('data-selected', 'true', { timeout: 25_000 });
    await expect(stage).toHaveAttribute('data-selected', 'false');
  });

  test('Contact et le nom font voyager la caméra sans quitter la page', async ({ page }) => {
    await openHome(page);
    const header = page.locator('header');
    await header.getByRole('link', { name: 'Contact' }).click();
    await expect(page).toHaveURL(/\/#contact$/);
    await expect(page.getByRole('heading', { level: 2, name: 'Arrivée : me contacter' })).toBeInViewport();
    await expect(page.locator('main')).not.toHaveAttribute('data-away', /.*/);

    await header.getByRole('link', { name: 'Lucas Da Silveira' }).click();
    await expect(page).toHaveURL(/\/#accueil$/);
    await expect(page.getByRole('heading', { level: 1 })).toBeInViewport();
  });

  test('le hot lap joue le tour, change de caméra puis se ferme', async ({ page }) => {
    // Sans carte graphique, le tour se joue au ralenti.
    test.setTimeout(90_000);
    await openHome(page);
    const opener = page.getByRole('button', { name: 'Lancer un hot lap' }).first();
    await opener.click();
    const player = page.getByRole('dialog', { name: 'Replay du tour' });
    await expect(player).toBeVisible();
    await expect(player.locator('[data-lap="chrono"]')).not.toHaveText('0:00.000');

    // Un clic sur la vidéo incrustée monte à bord.
    await player.getByRole('button', { name: 'Agrandir la vue embarquée' }).click();
    await expect(player).toHaveAttribute('data-view', 'board');

    // La bande basse présente le projet du virage, ou le tour là où il n'y en a pas.
    const title = player.locator('[data-lap="title"]');
    await player.getByRole('slider').fill('75');
    await expect(title).toHaveText('MrVeto');
    await player.getByRole('slider').fill('45');
    await expect(title).toHaveText('Hot lap');

    // À la ligne d'arrivée, le tour repart sans s'arrêter.
    await player.getByRole('slider').fill('100');
    await expect(player.locator('[data-lap="chrono"]')).toHaveText(/^0:0/, { timeout: 15_000 });
    await expect(player.getByRole('button', { name: 'Pause' })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(player).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test('en poursuite, le clavier prend le volant puis le rend', async ({ page }) => {
    test.setTimeout(90_000);
    // Petite fenêtre : sans carte graphique, le départ se jouerait au ralenti.
    await page.setViewportSize({ width: 860, height: 520 });
    await openHome(page);
    await page.getByRole('button', { name: 'Lancer un hot lap' }).first().click();
    const player = page.getByRole('dialog', { name: 'Replay du tour' });
    await player.getByRole('button', { name: 'Prendre le volant' }).click();
    await expect(player.getByRole('button', { name: 'Agrandir la vue embarquée' })).toBeHidden();
    await expect(player.getByRole('slider')).toBeHidden();

    // Rien ne bouge avant l'extinction des feux.
    const chrono = player.locator('[data-lap="chrono"]');
    await page.keyboard.down('ArrowUp');
    await expect(chrono).toHaveText('0:00.000');
    await expect(player.locator('[data-lap="lights"]')).toBeHidden({ timeout: 20_000 });
    await expect(player.locator('[data-lap="speed"]')).toHaveText(/^\d{2,3}$/, { timeout: 20_000 });
    await expect(chrono).not.toHaveText('0:00.000');
    await page.keyboard.up('ArrowUp');

    // Échap rend le volant, sans fermer le replay.
    await page.keyboard.press('Escape');
    await expect(player.getByRole('button', { name: 'Agrandir la vue embarquée' })).toBeVisible();
    await expect(player.getByRole('slider')).toBeVisible();
  });

  test('le tour se joue avec le son, qui se coupe et reste coupé', async ({ page }) => {
    await page.setViewportSize({ width: 860, height: 520 });
    await openHome(page);
    await page.getByRole('button', { name: 'Lancer un hot lap' }).first().click();
    const player = page.getByRole('dialog', { name: 'Replay du tour' });
    const film = page.locator('[data-lap="film"]');
    const sound = player.getByRole('button', { name: 'Son', exact: true });
    await expect(sound).toHaveAttribute('aria-pressed', 'true');
    await expect(film).toHaveJSProperty('muted', false);
    await sound.click();
    await expect(sound).toHaveAttribute('aria-pressed', 'false');
    await expect(film).toHaveJSProperty('muted', true);

    await openHome(page);
    await expect(film).toHaveJSProperty('muted', true);
  });

  test('sans clavier, le volant n’est pas proposé', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ ...devices['Pixel 7'], baseURL });
    const page = await context.newPage();
    await page.addInitScript(() => sessionStorage.setItem('ld-intro', 'off'));
    await openHome(page);
    await page.getByRole('button', { name: 'Lancer un hot lap' }).first().tap();
    const player = page.getByRole('dialog', { name: 'Replay du tour' });
    const take = player.getByRole('button', { name: 'Prendre le volant' });
    await expect(player).toBeVisible();
    await expect(take).toBeHidden();
    // Un clavier branché à une tablette se signale à sa première touche.
    await page.keyboard.press('ArrowUp');
    await expect(take).toBeVisible();
    await context.close();
  });

  test('« Monter à bord » démarre au virage du projet', async ({ page }) => {
    await openHome(page);
    await page.locator('#mrveto').getByRole('button', { name: 'Monter à bord' }).click();
    const player = page.getByRole('dialog', { name: 'Replay du tour' });
    await expect(player).toHaveAttribute('data-view', 'board');
    await expect(player.getByText('MrVeto', { exact: true })).toBeVisible();
    await expect(player.locator('[data-lap="chrono"]')).toHaveText(/^1:1\d\./);
  });

  test('sur téléphone, la vue « À bord » montre la vidéo entière avec l’habillage à côté', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await openHome(page);
    await page.getByRole('button', { name: 'Lancer un hot lap' }).first().click();
    const player = page.getByRole('dialog', { name: 'Replay du tour' });
    const box = async (name: string) => {
      const rect = await player.locator(`[data-lap="${name}"]`).boundingBox();
      if (!rect) throw new Error(`${name} n’est pas affiché`);
      return rect;
    };

    // En poursuite, le nom du virage reste lisible à côté du chrono.
    const turn = await box('turn');
    const chrono = await box('chrono');
    expect(turn.x + turn.width <= chrono.x || turn.y + turn.height <= chrono.y).toBe(true);

    await player.getByRole('button', { name: 'À bord', exact: true }).click();
    await player.getByRole('slider').fill('75');
    for (const [width, height] of [[390, 844], [390, 664], [375, 553], [360, 560]]) {
      await page.setViewportSize({ width, height });
      const film = await box('film');
      expect(film.width).toBeCloseTo(width, 0);
      expect(film.width / film.height).toBeCloseTo(16 / 9, 1);
      // Chrono, vitesse, texte puis commandes se suivent sous la vidéo, sans se chevaucher.
      let bottom = film.y + film.height;
      for (const name of ['chrono', 'speed', 'short', 'seek']) {
        const rect = await box(name);
        expect(rect.y).toBeGreaterThanOrEqual(bottom - 1);
        bottom = rect.y + rect.height;
      }
      await expect(player.getByRole('button', { name: 'Quitter' })).toBeInViewport({ ratio: 1 });
    }

    await page.setViewportSize({ width: 844, height: 340 });
    await expect(player.locator('[data-lap="film"]')).toHaveCSS('object-fit', 'contain');
    await expect(player.getByRole('button', { name: 'Quitter' })).toBeInViewport({ ratio: 1 });
  });

  test('la 404 ramène à la scène, et le bouton Retour fonctionne', async ({ page }) => {
    await page.goto('/cette-page-nexiste-pas');
    await page.getByRole('link', { name: 'Revenir sur la piste' }).click();
    await expect(page.locator('[data-state="ready"] canvas')).toHaveCount(1, { timeout: 20_000 });
    await page.goBack();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sortie de piste');
    await page.goForward();
    await expect(page.locator('[data-state="ready"] canvas')).toHaveCount(1, { timeout: 20_000 });
  });
});

test.describe('sans WebGL', () => {
  test('l’accueil reste une page classique, avec tous les projets', async ({ page }) => {
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
        return type.includes('webgl') ? null : Reflect.apply(original, this, [type, ...rest]);
      } as typeof original;
    });
    await page.goto('/');
    await expect(page.locator('[data-state="flat"]')).toHaveCount(1);
    await expect(page.getByRole('link', { name: /^Lire le projet/ })).toHaveCount(7);
    await expect(page.getByRole('button', { name: 'Lancer un hot lap' }).first()).toBeHidden();
  });
});

test.describe('Détail d’un projet', () => {
  test('s’ouvre dans la page, passe au virage suivant et se ferme', async ({ page }) => {
    await openHome(page);
    await page.getByRole('link', { name: 'Lire le projet DAStv' }).click();
    const dastv = page.getByRole('dialog', { name: 'DAStv' });
    await expect(dastv).toBeVisible();
    await expect(page).toHaveURL(/\/#projet-dastv$/);

    await dastv.getByRole('link', { name: /Lactiscan/ }).click();
    await expect(dastv).toBeHidden();
    const lactiscan = page.getByRole('dialog', { name: 'Lactiscan' });
    await expect(lactiscan).toBeVisible();
    await expect(page).toHaveURL(/\/#projet-lactiscan$/);

    // Le sommaire défile dans le volet, sans changer l'adresse.
    await lactiscan.getByRole('navigation', { name: 'Sommaire' }).getByRole('link', { name: /Le scan/ }).click();
    await expect(lactiscan.getByRole('heading', { name: /Le scan/ })).toBeInViewport();
    await expect(page).toHaveURL(/\/#projet-lactiscan$/);

    // Fermé, on se retrouve au virage du dernier projet lu.
    await lactiscan.getByRole('link', { name: 'Fermer' }).click();
    await expect(lactiscan).toBeHidden();
    await expect(page).toHaveURL(/\/#lactiscan$/);
    await expect(page.locator('#lactiscan').getByRole('heading', { level: 2 })).toBeInViewport();
  });

  test('se ferme avec Échap et avec le bouton Retour', async ({ page }) => {
    await openHome(page);
    const link = page.getByRole('link', { name: 'Lire le projet MrVeto' });
    const reader = page.getByRole('dialog', { name: 'MrVeto' });
    await link.click();
    await expect(reader).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(reader).toBeHidden();
    await expect(link).toBeFocused();

    await link.click();
    await expect(reader).toBeVisible();
    await page.goBack();
    await expect(reader).toBeHidden();
    await expect(page.locator('[data-state="ready"] canvas')).toHaveCount(1);
  });

  test('le dernier projet mène au contact', async ({ page }) => {
    await openHome(page);
    await page.getByRole('link', { name: 'Lire le projet Custom Linux' }).click();
    const reader = page.getByRole('dialog', { name: 'Custom Linux' });
    await reader.getByRole('link', { name: /Me contacter/ }).click();
    await expect(reader).toBeHidden();
    await expect(page).toHaveURL(/\/#contact$/);
    await expect(page.getByRole('heading', { level: 2, name: 'Arrivée : me contacter' })).toBeInViewport();
  });

  test('les anciennes adresses ouvrent le bon endroit', async ({ page, request }) => {
    expect((await request.get('/projets', { maxRedirects: 0 })).status()).toBe(308);
    await page.goto('/projets/lactiscan');
    await expect(page).toHaveURL(/\/#projet-lactiscan$/);
    await expect(page.getByRole('dialog', { name: 'Lactiscan' })).toBeVisible();
    await page.goto('/projects');
    await expect(page).toHaveURL(/\/#accueil$/);
    await page.goto('/contact');
    await expect(page).toHaveURL(/\/#contact$/);
    await expect(page.getByRole('heading', { level: 2, name: 'Arrivée : me contacter' })).toBeInViewport();
  });
});

test('les moteurs de recherche ont tout sans JavaScript', async ({ request }) => {
  const html = await (await request.get('/')).text();
  expect(html).toContain('<link rel="canonical" href="https://ldasilveira.fr/"/>');
  // Pas de vignette dans les moteurs, mais l'image au nom du site pour les partages de lien.
  expect(html).toMatch(/<meta name="robots" content="index, follow,[^"]*max-image-preview:none/);
  expect(html).toMatch(/<meta property="og:image" content="https:\/\/ldasilveira\.fr\/opengraph-image\.png/);
  for (const slug of ['acpaddock', 'customlinux', 'dastv', 'lactiscan', 'mrveto', 'spotifystats', 'stage']) {
    expect(html).toContain(`id="projet-${slug}"`);
  }
  // Aucune capture de projet dans les données structurées, elle deviendrait la vignette du site.
  const jsonLd = html.match(/<script type="application\/ld\+json">.*?<\/script>/g) ?? [];
  expect(jsonLd).toHaveLength(2);
  expect(jsonLd.join('')).toContain('/og-square.png');
  expect(jsonLd.join('')).not.toContain('/images/');
  expect(await (await request.get('/robots.txt')).text()).toContain('Sitemap: https://ldasilveira.fr/sitemap.xml');
  expect(await (await request.get('/sitemap.xml')).text()).toMatch(/<lastmod>\d{4}-\d\d-\d\dT/);
});

test('la 404 s’affiche', async ({ page }) => {
  const response = await page.goto('/cette-page-nexiste-pas');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sortie de piste');
  await expect(page.getByRole('link', { name: 'Revenir sur la piste' })).toHaveAttribute('href', '/');
});

test.describe('animations réduites', () => {
  test.use({ reducedMotion: 'reduce' });

  test('aucune vidéo ne se lance', async ({ page }) => {
    await openHome(page);
    await page.locator(`${cornerList} a`).first().hover();
    await page.waitForTimeout(500);
    const playing = await page.evaluate(() =>
      Array.from(document.querySelectorAll('video')).filter((v) => !v.paused).length,
    );
    expect(playing).toBe(0);
  });
});

test.describe('la souris fait avancer sur ordinateur', () => {
  // Petite fenêtre pour aller plus vite sans carte graphique.
  test.use({ viewport: { width: 900, height: 640 } });

  const cursor = (page: Page) => page.locator('[data-stage="cursor"]');
  const disc = (page: Page) => cursor(page).locator('> :first-child');
  /** Un endroit de la scène sans lien ni texte. */
  const scene = [620, 480] as const;

  test('un clic mène au virage suivant, la molette ne défile plus', async ({ page }) => {
    test.setTimeout(60_000);
    await openHome(page);
    await page.mouse.move(...scene);
    await expect(disc(page)).toBeVisible();
    await expect(cursor(page)).toHaveText('Démarrer le tour');
    await page.mouse.wheel(0, 900);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    await page.mouse.click(...scene);
    await expect(cursor(page)).toHaveText('En route…');
    await expect(cursor(page)).toHaveText('Vers Lactiscan', { timeout: 20_000 });
    await expect(page).toHaveURL(/\/#dastv$/);
    await expect(page.getByRole('heading', { level: 2, name: 'DAStv' })).toBeInViewport();

    // Une fenêtre redimensionnée reste à la même étape.
    await page.setViewportSize({ width: 860, height: 760 });
    await expect(page.getByRole('heading', { level: 2, name: 'DAStv' })).toBeInViewport({ ratio: 1 });
    await expect(cursor(page)).toHaveText('Vers Lactiscan');
  });

  test('le curseur s’efface sur un vrai bouton, qui garde son rôle', async ({ page }) => {
    await page.goto('/#dastv');
    await expect(page.locator('[data-state="ready"]')).toBeAttached({ timeout: 20_000 });
    await page.mouse.move(...scene);
    await expect(disc(page)).toBeVisible();
    const read = page.locator('#dastv').getByRole('link', { name: 'Lire le projet' });
    await read.hover();
    await expect(disc(page)).toBeHidden();
    await read.click();
    await expect(page).toHaveURL(/\/#projet-dastv$/);
    await expect(disc(page)).toBeHidden();
  });

  test('les flèches du clavier avancent et reculent', async ({ page }) => {
    test.setTimeout(60_000);
    await openHome(page);
    await page.keyboard.press('ArrowDown');
    await expect(cursor(page)).toHaveText('Vers Lactiscan', { timeout: 20_000 });
    await page.keyboard.press('ArrowUp');
    await expect(cursor(page)).toHaveText('Démarrer le tour', { timeout: 20_000 });
    await expect(page.getByRole('heading', { level: 1 })).toBeInViewport();
  });

  test('à l’arrivée, « C’est reparti pour un tour » remonte tout en haut', async ({ page }) => {
    await page.goto('/#contact');
    await expect(page.locator('[data-state="ready"]')).toBeAttached({ timeout: 20_000 });
    await expect(page.locator('footer')).toBeInViewport({ ratio: 1, timeout: 15_000 });
    await page.mouse.move(...scene);
    await expect(disc(page)).toBeHidden();
    await page.getByRole('link', { name: 'C’est reparti pour un tour' }).click();
    await expect(page).toHaveURL(/\/#accueil$/);
    await expect(page.getByRole('heading', { level: 1 })).toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });
});

test.describe('avancer au bouton sur téléphone', () => {
  test.use({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true });

  const bar = (page: Page) => page.getByRole('navigation', { name: 'Avancer sur le circuit' });

  test('le bouton mène de virage en virage et son texte suit', async ({ page }) => {
    test.setTimeout(60_000);
    await openHome(page);
    const heading = (name: string) => page.getByRole('heading', { level: 2, name, exact: true });

    // Le doigt ne fait plus défiler la page.
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY)).toBe('hidden');

    await bar(page).getByRole('link', { name: 'Démarrer le tour' }).tap();
    await expect(bar(page).getByRole('link', { name: 'En route…' })).toBeVisible();
    await expect(bar(page).getByRole('link', { name: 'Vers Lactiscan' })).toBeVisible({ timeout: 15_000 });
    await expect(heading('DAStv')).toBeInViewport();
    await expect(page).toHaveURL(/\/#dastv$/);

    await bar(page).getByRole('link', { name: 'Vers Lactiscan' }).tap();
    await expect(bar(page).getByRole('link', { name: 'Vers AC Paddock' })).toBeVisible({ timeout: 15_000 });
    await expect(heading('Lactiscan')).toBeInViewport();

    await bar(page).getByRole('link', { name: 'Étape précédente' }).tap();
    await expect(bar(page).getByRole('link', { name: 'Vers Lactiscan' })).toBeVisible({ timeout: 15_000 });
    await expect(heading('DAStv')).toBeInViewport();
  });

  test('le tour va jusqu’au contact quand le téléphone arrondit le défilement', async ({ page }) => {
    test.setTimeout(120_000);
    // Android arrête la page au pixel physique, parfois juste avant l'endroit demandé.
    await page.addInitScript(() => {
      const native = Object.getOwnPropertyDescriptor(window, 'scrollY')?.get;
      const ratio = 2.625;
      Object.defineProperty(window, 'scrollY', { get: () => Math.floor(native?.call(window) * ratio) / ratio });
    });
    await openHome(page);
    const labels = [
      'Démarrer le tour',
      'Vers Lactiscan',
      'Vers AC Paddock',
      'Vers SpotiFiles',
      'Vers MrVeto',
      'Vers Stage Agence Élixir',
      'Vers Custom Linux',
      'Boucler le tour',
      'Franchir l’arrivée',
    ];
    for (const label of labels) {
      await bar(page).getByRole('link', { name: label }).tap({ timeout: 15_000 });
      // Trois virages sans projet avant MrVeto : la voiture y passe en accéléré.
      const pace = label === 'Vers MrVeto' ? 'En accéléré…' : 'En route…';
      await expect(bar(page).getByRole('link', { name: pace })).toBeVisible();
    }
    await expect(bar(page).getByRole('link', { name: 'Refaire un tour' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('heading', { level: 2, name: 'Arrivée : me contacter' })).toBeInViewport();
  });

  test('au départ, les pastilles de la carte ne passent pas sur la liste', async ({ page }) => {
    await openHome(page);
    // À chaque image du départ : où en sont les pastilles et la liste, tant qu'on les voit.
    await page.evaluate(() => {
      const seen: { overlap: number; drift: number }[] = [];
      Object.assign(window, { seen });
      const layer = document.querySelector<HTMLElement>('[data-stage="pins"]');
      const list = document.querySelector<HTMLElement>('ol[aria-label="Les virages du tour"]');
      if (!layer || !list) return;
      const start = list.getBoundingClientRect().top;
      const look = () => {
        const top = list.getBoundingClientRect().top;
        if (Number(layer.style.opacity) > 0.05 && layer.style.visibility !== 'hidden') {
          const lowest = Math.max(...Array.from(layer.querySelectorAll('a > *'), (el) => el.getBoundingClientRect().bottom));
          seen.push({ overlap: lowest - top, drift: Math.abs(top - start) });
        }
        requestAnimationFrame(look);
      };
      look();
    });
    await bar(page).getByRole('link', { name: 'Démarrer le tour' }).tap();
    await expect(bar(page).getByRole('link', { name: 'Vers Lactiscan' })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-stage="pins"]')).toBeHidden();
    const seen = await page.evaluate(() => (window as unknown as { seen: { overlap: number; drift: number }[] }).seen);
    expect(seen.length).toBeGreaterThan(0);
    expect(Math.max(...seen.map(({ overlap }) => overlap))).toBeLessThanOrEqual(3);
    expect(Math.max(...seen.map(({ drift }) => drift))).toBeLessThanOrEqual(1);
  });

  test('à l’arrivée, les crédits s’affichent et le bouton propose un nouveau tour', async ({ page }) => {
    await page.goto('/#tour');
    await expect(page.locator('footer')).toBeHidden();
    await bar(page).getByRole('link', { name: 'Franchir l’arrivée' }).tap({ timeout: 20_000 });
    const again = bar(page).getByRole('link', { name: 'Refaire un tour' });
    await expect(again).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('footer')).toBeInViewport({ ratio: 1 });
    await again.tap();
    await expect(bar(page).getByRole('link', { name: 'Démarrer le tour' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('heading', { level: 1 })).toBeInViewport();
  });

  test('chaque étape tient dans l’écran, au-dessus du bouton', async ({ page }) => {
    for (const [width, height] of [[412, 760], [390, 742], [412, 620], [390, 664], [375, 553], [360, 640], [360, 560], [320, 520]]) {
      await page.setViewportSize({ width, height });
      if (page.url() === 'about:blank') await openHome(page);
      else await page.waitForTimeout(300);
      const layout = await page.evaluate(() => {
        const limit = window.innerHeight - 62;
        return Array.from(document.querySelectorAll<HTMLElement>('main > section > div')).map((stage) => {
          const boxes = Array.from(stage.querySelectorAll<HTMLElement>('a, button, h1, h2')).filter((el) => el.offsetParent);
          const top = stage.getBoundingClientRect().top;
          return {
            id: stage.parentElement?.id,
            above: Math.min(...boxes.map((el) => el.getBoundingClientRect().top - top)) >= 60,
            below: Math.max(...boxes.map((el) => el.getBoundingClientRect().bottom - top)) <= limit,
          };
        });
      });
      expect(layout.filter(({ above, below }) => !above || !below), `${width}x${height}`).toEqual([]);
      // La carte garde sa place, même dans un navigateur intégré à une appli, moins haut.
      const map = await page.locator('[data-stage="map"]').boundingBox();
      expect(map?.height, `carte en ${width}x${height}`).toBeGreaterThan(width * 0.4);
      // Les pastilles restent dans la carte, sans toucher la liste ni se recouvrir.
      const pins = await page.locator('[data-stage="pins"] a > *').evaluateAll((badges) =>
        badges.map((badge) => {
          const { left, right, top, bottom, width: size } = badge.getBoundingClientRect();
          return { left, right, top, bottom, size, x: (left + right) / 2, y: (top + bottom) / 2 };
        }),
      );
      for (const [i, pin] of pins.entries()) {
        expect(pin.top).toBeGreaterThanOrEqual((map?.y ?? 0) - 1);
        expect(pin.bottom).toBeLessThanOrEqual((map?.y ?? 0) + (map?.height ?? 0) + 1);
        expect(pin.left).toBeGreaterThanOrEqual(0);
        expect(pin.right).toBeLessThanOrEqual(width);
        for (const other of pins.slice(i + 1)) expect(Math.hypot(pin.x - other.x, pin.y - other.y)).toBeGreaterThan(pin.size - 1);
      }
    }
  });
});

test.describe('menu mobile', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('s’ouvre, se ferme (bouton, Échap) et suit les liens', async ({ page }) => {
    await page.goto('/');
    const trigger = page.getByRole('button', { name: 'Menu' });
    const dialog = page.getByRole('dialog', { name: 'Menu' });

    await trigger.click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('data-state', 'open');
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');

    await dialog.getByRole('button', { name: 'Fermer' }).click();
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();

    await trigger.click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    await trigger.click();
    await dialog.getByRole('link', { name: /^Contact/ }).click();
    await expect(page).toHaveURL(/\/#contact$/);
    await expect(dialog).toBeHidden();
  });
});

test('une image d’article passe au premier plan puis revient', async ({ page }) => {
  await page.goto('/#projet-acpaddock');
  const trigger = page.getByRole('button', { name: "Agrandir l'image : Page de connexion Discord" });
  await trigger.click();

  const dialog = page.getByRole('dialog', { name: 'Page de connexion Discord' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Fermer' })).toBeFocused();
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page.getByRole('dialog', { name: 'AC Paddock' })).toBeVisible();
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('');
});

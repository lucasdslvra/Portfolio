import { expect, test, type Page } from '@playwright/test';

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
  test("se jouent à chaque chargement, pas en navigation interne", async ({ page }) => {
    await page.goto('/projets');
    const root = page.locator('html');
    await expect(root).toHaveAttribute('data-intro', '');
    await expect(root).not.toHaveAttribute('data-intro', /.*/, { timeout: 6000 });

    // Retour à l'accueil par un lien : pas de feux.
    await page.locator('header').getByRole('link', { name: 'Lucas Da Silveira' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(root).not.toHaveAttribute('data-intro', /.*/);

    // Rafraîchissement : les feux reviennent.
    await page.reload();
    await expect(root).toHaveAttribute('data-intro', '');
  });

  test("attendent que la scène 3D de l'accueil soit prête", async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => document.documentElement.getAttribute('data-intro') === 'go');
    await expect(page.locator('[data-state]').first()).toHaveAttribute('data-state', 'ready', { timeout: 100 });
  });

  test('un clic passe l’intro', async ({ page }) => {
    await page.goto('/');
    await page.mouse.click(10, 10);
    await expect(page.locator('html')).not.toHaveAttribute('data-intro', /.*/, { timeout: 1500 });
  });
});

test.describe('Accueil', () => {
  test('la liste des virages se parcourt au clavier et mène au projet', async ({ page }) => {
    await openHome(page);
    const rows = page.locator(`${cornerList} a`);
    await expect(rows).toHaveCount(7);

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
    await openHome(page);
    const opener = page.getByRole('button', { name: 'Lancer un hot lap' }).first();
    await opener.click();
    const player = page.getByRole('dialog', { name: 'Replay du tour' });
    await expect(player).toBeVisible();
    await expect(player.locator('[data-lap="chrono"]')).not.toHaveText('0:00.000');

    await player.getByRole('button', { name: 'À bord' }).click();
    await expect(player).toHaveAttribute('data-view', 'board');

    // La bande basse présente le projet du virage, ou le tour là où il n'y en a pas.
    const title = player.locator('[data-lap="title"]');
    await player.getByRole('slider').fill('75');
    await expect(title).toHaveText('MrVeto');
    await player.getByRole('slider').fill('45');
    await expect(title).toHaveText('Hot lap');

    await page.keyboard.press('Escape');
    await expect(player).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test('« Monter à bord » démarre au virage du projet', async ({ page }) => {
    await openHome(page);
    await page.locator('#mrveto').getByRole('button', { name: 'Monter à bord' }).click();
    const player = page.getByRole('dialog', { name: 'Replay du tour' });
    await expect(player).toHaveAttribute('data-view', 'board');
    await expect(player.getByText('MrVeto', { exact: true })).toBeVisible();
    await expect(player.locator('[data-lap="chrono"]')).toHaveText(/^1:1\d\./);
  });

  test('la scène survit à un aller-retour vers un article', async ({ page }) => {
    await openHome(page);
    await page.getByRole('link', { name: 'Lire le projet DAStv' }).click();
    await expect(page).toHaveURL(/\/projets\/dastv$/);
    await page.goBack();
    await expect(page.locator('[data-state="ready"] canvas')).toHaveCount(1);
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
    await expect(page.getByRole('link', { name: /^Lire le projet/ })).toHaveCount(6);
    await expect(page.getByRole('button', { name: 'Lancer un hot lap' }).first()).toBeHidden();
  });
});

test('les filtres de /projets changent l’URL et la liste', async ({ page }) => {
  await page.goto('/projets');
  const titles = page.locator('main article h2');
  await expect(titles).toHaveCount(6);

  const equipe = page.getByRole('button', { name: /^Équipe/ });
  await equipe.click();
  await expect(page).toHaveURL(/\/projets\?cat=equipe$/);
  await expect(equipe).toHaveAttribute('aria-pressed', 'true');
  await expect(titles).toHaveCount(1);
  await expect(titles.first()).toHaveText('MrVeto');

  await page.getByRole('button', { name: /^Tous/ }).click();
  await expect(page).toHaveURL(/\/projets$/);
  await expect(titles).toHaveCount(6);
});

test('le bouton copier copie l’adresse e-mail', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/contact');
  await page.getByRole('button', { name: "Copier l'adresse" }).click();
  await expect(page.getByRole('button', { name: 'Adresse copiée ✓' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('lucasdslvra@gmail.com');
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

test('les liens internes passent par une transition de page et naviguent', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    const w = window as Window & { transitions?: number };
    w.transitions = 0;
    const original = document.startViewTransition.bind(document);
    document.startViewTransition = (cb) => {
      w.transitions = (w.transitions ?? 0) + 1;
      return original(cb);
    };
  });
  await page.getByRole('link', { name: 'Lire le projet DAStv' }).click();
  await expect(page).toHaveURL(/\/projets\/dastv$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('DAStv');
  expect(await page.evaluate(() => (window as Window & { transitions?: number }).transitions)).toBe(1);
});

test.describe('menu mobile', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('s’ouvre, se ferme (bouton, Échap) et suit les liens', async ({ page }) => {
    await page.goto('/projets/acpaddock');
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
    await expect(page).toHaveURL(/\/contact$/);
    await expect(dialog).toBeHidden();
  });
});

test('une image d’article passe au premier plan puis revient', async ({ page }) => {
  await page.goto('/projets/acpaddock');
  const trigger = page.getByRole('button', { name: "Agrandir l'image : Page de connexion Discord" });
  await trigger.click();

  const dialog = page.getByRole('dialog', { name: 'Page de connexion Discord' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Fermer' })).toBeFocused();
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('');
});

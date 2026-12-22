import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Ajoute une empreinte du contenu (`?v=…`) aux fichiers de public/ : /clips/* et /3d/* sont mis en cache un an
 * (immutable), l'URL change donc dès que le fichier change (clip réencodé, télémétrie régénérée).
 */
export function versioned(url: string): string;
export function versioned(url: string | undefined): string | undefined;
export function versioned(url: string | undefined): string | undefined {
  if (!url || !url.startsWith('/')) return url;
  const file = join(process.cwd(), 'public', url);
  if (!existsSync(file)) {
    console.warn(`[médias] Fichier introuvable dans public/ : ${url}`);
    return url;
  }
  const hash = createHash('sha1').update(readFileSync(file)).digest('hex').slice(0, 10);
  return `${url}?v=${hash}`;
}

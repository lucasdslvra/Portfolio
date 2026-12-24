import { execFileSync } from 'node:child_process';
import type { MetadataRoute } from 'next';
import { getProjects } from '@/lib/projects';
import { SITE_URL } from '@/lib/site';

/**
 * Date du dernier commit qui a touché la page. Bing et d'autres moteurs s'en servent pour décider de repasser :
 * elle doit suivre les vrais changements, pas chaque build. Sans dépôt git, la date du projet le plus récent.
 */
function lastModified(): string {
  try {
    const date = execFileSync('git', ['log', '-1', '--format=%cI', '--', 'app', 'components', 'content', 'lib', 'public'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (date) return new Date(date).toISOString();
  } catch {
    // git absent du build
  }
  return getProjects()
    .map((p) => p.date)
    .sort()
    .at(-1) as string;
}

export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: `${SITE_URL}/`, lastModified: lastModified() }];
}

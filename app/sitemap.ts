import type { MetadataRoute } from 'next';
import { getProjects } from '@/lib/projects';
import { SITE_URL } from '@/lib/site';

export default function sitemap(): MetadataRoute.Sitemap {
  const dates = getProjects().map((p) => p.date);
  return [{ url: `${SITE_URL}/`, lastModified: dates.sort().at(-1) ?? new Date().toISOString(), priority: 1 }];
}

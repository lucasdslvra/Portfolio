import type { SceneAssets } from '@/lib/scene/types';

/**
 * Données du circuit demandées dès la lecture du HTML, sans attendre le code de la scène. La voiture, bien plus
 * lourde, part juste après ce code (voir lib/scene/stage.ts) pour ne pas le retarder.
 */
export function ScenePreloads({ assets }: { assets: SceneAssets }) {
  return (
    <>
      {[assets.decor, assets.terrain, assets.telemetry].map((href) => (
        <link key={href} rel="preload" as="fetch" href={href} crossOrigin="anonymous" fetchPriority="low" />
      ))}
    </>
  );
}

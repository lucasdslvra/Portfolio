const CAR_URL = 'https://sketchfab.com/3d-models/porsche-992-gt3r-rexy-858bfc7639cd44d2bc0f9c1963d00161';

/** Crédits exigés par les licences du modèle de voiture (CC BY 4.0) et des données de la carte (ODbL, Licence Ouverte). */
export function SceneCredits() {
  return (
    <span>
      Voiture :{' '}
      <a href={CAR_URL} target="_blank" rel="noopener">
        Porsche 992 GT3R (Rexy)
      </a>{' '}
      par toddeppe,{' '}
      <a href="https://creativecommons.org/licenses/by/4.0/deed.fr" target="_blank" rel="noopener">
        CC BY 4.0
      </a>
      , allégée ·{' '}
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">
        Plan : © OpenStreetMap, Overture Maps
      </a>
      ,{' '}
      <a href="https://geoservices.ign.fr/bdortho" target="_blank" rel="noopener">
        IGN
      </a>
    </span>
  );
}

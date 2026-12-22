const PREFIX = 'projet-';

/** Identifiant du volet d'un projet, qui sert aussi d'adresse : /#projet-lactiscan. */
export const readerId = (slug: string) => `${PREFIX}${slug}`;

/* De twee DOM-hulpjes die het optiescherm en de popup allebei nodig hebben.
 * Niets anders: geen state, geen `chrome.*`. */

/** Een element met een class, en eventueel tekst — nooit HTML, dus een
 *  winkeltitel kan geen opmaak of script meebrengen. */
export function el(tag: string, klasse: string, tekst?: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = klasse;
  if (tekst !== undefined) e.textContent = tekst;
  return e;
}

/** Maak een node leeg zonder de node zelf te vervangen (listeners en refs
 *  blijven dus geldig). */
export function leeg(node: HTMLElement): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

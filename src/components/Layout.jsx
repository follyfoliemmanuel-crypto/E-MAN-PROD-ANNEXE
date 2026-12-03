// En-tête et pied de page communs à toutes les pages publiques.
import React, { useEffect, useRef } from 'react';
import { ANNEXE } from '../content/annexe.js';

export const NAV = [
  ['/', 'Accueil'], ['/depot', 'Déposer des fichiers'], ['/services', 'Services'], ['/qr-code', 'Dépôt par QR code'], ['/nous-trouver', 'Nous trouver'],
];
const activeOf = (path) => (path.startsWith('/d/') ? '/depot' : path);

export function Header({ path }) {
  const active = activeOf(path);
  const nav = useRef(null);
  // Téléphone : le menu défile horizontalement ; la page ouverte y est rendue visible.
  useEffect(() => {
    const el = nav.current?.querySelector('[aria-current="page"]');
    if (el && nav.current.scrollWidth > nav.current.clientWidth) nav.current.scrollLeft = el.offsetLeft - 24;
  }, [active]);
  return (
    <>
      <div className="topbar">
        <div className="wrap row">
          <span>{ANNEXE.name} · Yésuvito, Lomé</span>
          <span>WhatsApp <a href={ANNEXE.whatsappLink} rel="noopener">{ANNEXE.whatsapp}</a>{ANNEXE.hours ? ` · ${ANNEXE.hours}` : ''}</span>
        </div>
      </div>
      <header className="site">
        <div className="wrap row">
          <a href="/" className="brand"><img src="/logo-eman-prod.png" alt="E-MAN PROD" height="36" /><span>Annexe</span></a>
          <nav aria-label="Navigation principale" ref={nav}>
            {NAV.map(([href, label]) => <a key={href} href={href} aria-current={active === href ? 'page' : undefined}>{label}</a>)}
          </nav>
          <a href="/connexion" className="members">Espace membres</a>
        </div>
      </header>
    </>
  );
}

export function Footer() {
  return (
    <footer className="site">
      <div className="wrap cols">
        <div><p className="t">E-MAN PROD · Annexe</p><p>{ANNEXE.address}<br />WhatsApp {ANNEXE.whatsapp}</p></div>
        <div><p className="t">Pages</p><p className="links">{NAV.slice(1).map(([href, label]) => <a key={href} href={href}>{label}</a>)}</p></div>
        <div><p className="t">Le siège</p><p>{ANNEXE.siege.name}<br /><a href={ANNEXE.siege.site}>emanprod.com</a></p></div>
      </div>
      <div className="wrap row legal"><span>© {new Date().getFullYear()} E-MAN PROD · {ANNEXE.name}</span></div>
    </footer>
  );
}

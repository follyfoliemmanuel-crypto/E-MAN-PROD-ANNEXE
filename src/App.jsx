// Pages de l'annexe : site public, connexion des membres (/connexion, /invitation, /mot-de-passe)
// et espace des membres (/espace/…), où chaque donnée passe par l'API qui vérifie les droits.
import React, { useEffect } from 'react';
import { Header, Footer } from './components/Layout.jsx';
import { Home } from './pages/Home.jsx';
import { Depot } from './pages/Depot.jsx';
import { Services } from './pages/Services.jsx';
import { QrPage } from './pages/QrPage.jsx';
import { Contact } from './pages/Contact.jsx';
import { Connexion, SetPassword } from './espace/Auth.jsx';
import { Espace } from './espace/Espace.jsx';

const TITLES = { '/': 'Accueil', '/depot': 'Déposer des fichiers', '/services': 'Services', '/qr-code': 'Dépôt par QR code', '/nous-trouver': 'Nous trouver' };

function NotFound() {
  return <section className="pageHead tall"><div className="wrap"><h1>Page introuvable</h1><p className="lead"><a href="/">Retour à l’accueil</a></p></div></section>;
}

export function route(path) {
  const p = path.replace(/\/+$/, '') || '/';
  const qr = p.match(/^\/d\/([A-HJ-NP-Z2-9]{6})$/i);
  if (qr) return { page: <Depot qrCode={qr[1].toUpperCase()} />, title: 'Déposer des fichiers' };
  if (p === '/connexion') return { page: <Connexion />, title: 'Connexion des membres' };
  const tok = p.match(/^\/(invitation|mot-de-passe)\/([A-Za-z0-9_-]{43})$/);
  if (tok) return { page: <SetPassword token={tok[2]} kind={tok[1] === 'invitation' ? 'invitation' : 'reset'} />, title: tok[1] === 'invitation' ? 'Invitation' : 'Nouveau mot de passe' };
  const page = { '/': <Home />, '/depot': <Depot />, '/services': <Services />, '/qr-code': <QrPage />, '/nous-trouver': <Contact /> }[p];
  return page ? { page, title: TITLES[p] } : { page: <NotFound />, title: 'Page introuvable' };
}

export function App() {
  const path = window.location.pathname;
  const espace = /^\/espace(\/|$)/.test(path);
  const { page, title } = espace ? { page: null, title: 'Espace des membres' } : route(path);
  useEffect(() => { document.title = `${title} — E-MAN PROD Annexe`; }, [title]);
  if (espace) return <><a className="skip" href="#contenu">Aller au contenu</a><Espace path={path} /></>;
  return (
    <>
      <a className="skip" href="#contenu">Aller au contenu</a>
      <Header path={path.replace(/\/+$/, '') || '/'} />
      <main id="contenu">{page}</main>
      <Footer />
    </>
  );
}

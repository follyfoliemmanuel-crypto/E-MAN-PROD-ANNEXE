// Pages de l'annexe : site public, connexion des membres (/connexion, /invitation, /mot-de-passe)
// et espace des membres (/espace/…), où chaque donnée passe par l'API qui vérifie les droits.
import React, { useEffect } from 'react';
import { Header, Footer } from './components/Layout.jsx';
import { Home } from './pages/Home.jsx';
import { Depot } from './pages/Depot.jsx';
import { DepotPoster } from './pages/DepotPoster.jsx';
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
  if (p === '/connexion') return { page: <Connexion />, title: 'Connexion des membres' };
  const tok = p.match(/^\/(invitation|mot-de-passe)\/([A-Za-z0-9_-]{43})$/);
  if (tok) return { page: <SetPassword token={tok[2]} kind={tok[1] === 'invitation' ? 'invitation' : 'reset'} />, title: tok[1] === 'invitation' ? 'Invitation' : 'Nouveau mot de passe' };
  const page = { '/': <Home />, '/services': <Services />, '/qr-code': <QrPage />, '/nous-trouver': <Contact /> }[p];
  return page ? { page, title: TITLES[p] } : { page: <NotFound />, title: 'Page introuvable' };
}

export function App() {
  const path = window.location.pathname;
  const espace = /^\/espace(\/|$)/.test(path);
  // Dépôt de fichiers : pages autonomes, comme au siège (ni menu ni pied de page).
  // Ancien lien /d/CODE : même formulaire (un seul lien permanent, /depot).
  const depot = /^\/(depot|d\/[A-Za-z0-9]{6})\/?$/.test(path);
  const poster = /^\/depot\/affiche\/?$/.test(path);
  const { page, title } = espace ? { page: null, title: 'Espace des membres' } : depot ? { page: null, title: 'Déposer des fichiers' } : poster ? { page: null, title: 'Affiche du QR code' } : route(path);
  useEffect(() => { document.title = `${title} — E-MAN PROD Annexe`; }, [title]);
  if (depot || poster) return <div className="sg depotPage">{poster ? <DepotPoster /> : <Depot />}</div>;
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

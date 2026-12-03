// Pages de l'annexe. Le site public est servi tel quel ; l'espace des membres (phase 2) n'affiche
// encore aucune donnée : tout passera par l'API, qui vérifiera chaque droit.
import React, { useEffect } from 'react';
import { Header, Footer } from './components/Layout.jsx';
import { Home } from './pages/Home.jsx';
import { Depot } from './pages/Depot.jsx';
import { Services } from './pages/Services.jsx';
import { QrPage } from './pages/QrPage.jsx';
import { Contact } from './pages/Contact.jsx';

const PRIVATE = /^\/(espace|connexion|invitation|mot-de-passe)(\/|$)/;
const TITLES = { '/': 'Accueil', '/depot': 'Déposer des fichiers', '/services': 'Services', '/qr-code': 'Dépôt par QR code', '/nous-trouver': 'Nous trouver' };

function Private() {
  return (
    <section className="pageHead tall">
      <div className="wrap">
        <h1>Espace des membres</h1>
        <p className="lead">La connexion des membres de l’annexe ouvrira prochainement. Aucune inscription publique n’est possible.</p>
      </div>
    </section>
  );
}
function NotFound() {
  return <section className="pageHead tall"><div className="wrap"><h1>Page introuvable</h1><p className="lead"><a href="/">Retour à l’accueil</a></p></div></section>;
}

export function route(path) {
  const p = path.replace(/\/+$/, '') || '/';
  const qr = p.match(/^\/d\/([A-HJ-NP-Z2-9]{6})$/i);
  if (qr) return { page: <Depot qrCode={qr[1].toUpperCase()} />, title: 'Déposer des fichiers' };
  if (PRIVATE.test(p)) return { page: <Private />, title: 'Espace des membres' };
  const page = { '/': <Home />, '/depot': <Depot />, '/services': <Services />, '/qr-code': <QrPage />, '/nous-trouver': <Contact /> }[p];
  return page ? { page, title: TITLES[p] } : { page: <NotFound />, title: 'Page introuvable' };
}

export function App() {
  const path = window.location.pathname;
  const { page, title } = route(path);
  useEffect(() => { document.title = `${title} — E-MAN PROD Annexe`; }, [title]);
  return (
    <>
      <a className="skip" href="#contenu">Aller au contenu</a>
      <Header path={path.replace(/\/+$/, '') || '/'} />
      <main id="contenu">{page}</main>
      <Footer />
    </>
  );
}

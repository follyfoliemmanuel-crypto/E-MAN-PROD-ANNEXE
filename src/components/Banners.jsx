// Bannières de l'accueil : défilement toutes les 6 s (arrêté si la personne préfère moins
// d'animations), flèches et points accessibles au clavier.
import React, { useEffect, useState } from 'react';
import { BANNERS as FALLBACK } from '../content/banners.js';

// Bannières gérées dans l'espace des membres ; en cas de souci réseau, celles du code.
export function Banners() {
  const [BANNERS, setBanners] = useState(null);
  const [i, setI] = useState(0);
  useEffect(() => {
    fetch('/api/v1/public?banners=1').then((r) => (r.ok ? r.json() : Promise.reject())).then((d) => setBanners(d.banners)).catch(() => setBanners(FALLBACK));
  }, []);
  const n = BANNERS?.length || 0;
  const go = (k) => setI(((k % n) + n) % n);
  useEffect(() => {
    if (n < 2 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const t = setInterval(() => setI((x) => (x + 1) % n), 6000);
    return () => clearInterval(t);
  }, [n]);
  if (BANNERS === null) return <section className="banners" aria-hidden="true"><div className="wrap" /></section>;
  if (!n) return null;
  const b = BANNERS[i];
  return (
    <section className="banners" aria-roledescription="carrousel" aria-label="Bannières">
      <img src={b.img} alt={b.alt} />
      <div className="wrap">
        <div className="panel">
          {b.tag && <p className="tag">{b.tag}</p>}
          <h1>{b.title}</h1>
          {b.text && <p>{b.text}</p>}
          {b.cta && b.href && <a href={b.href}>{b.cta}</a>}
        </div>
      </div>
      {n > 1 && (
        <div className="controls">
          <button type="button" className="arrow" aria-label="Bannière précédente" onClick={() => go(i - 1)}>‹</button>
          {BANNERS.map((x, k) => (
            <button key={x.id || x.img} type="button" className="dot" aria-label={`Bannière ${k + 1} : ${x.title}`} aria-current={k === i} onClick={() => go(k)}><span /></button>
          ))}
          <button type="button" className="arrow" aria-label="Bannière suivante" onClick={() => go(i + 1)}>›</button>
        </div>
      )}
    </section>
  );
}

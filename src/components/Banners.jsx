// Bannières de l'accueil : défilement toutes les 6 s (arrêté si la personne préfère moins
// d'animations), flèches et points accessibles au clavier.
import React, { useEffect, useState } from 'react';
import { BANNERS } from '../content/banners.js';

export function Banners() {
  const [i, setI] = useState(0);
  const n = BANNERS.length;
  const go = (k) => setI(((k % n) + n) % n);
  useEffect(() => {
    if (n < 2 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const t = setInterval(() => setI((x) => (x + 1) % n), 6000);
    return () => clearInterval(t);
  }, [n]);
  if (!n) return null;
  const b = BANNERS[i];
  return (
    <section className="banners" aria-roledescription="carrousel" aria-label="Bannières">
      <img src={b.img} alt={b.alt} />
      <div className="wrap">
        <div className="panel">
          <p className="tag">{b.tag}</p>
          <h1>{b.title}</h1>
          <p>{b.text}</p>
          <a href={b.href}>{b.cta}</a>
        </div>
      </div>
      {n > 1 && (
        <div className="controls">
          <button type="button" className="arrow" aria-label="Bannière précédente" onClick={() => go(i - 1)}>‹</button>
          {BANNERS.map((x, k) => (
            <button key={x.img} type="button" className="dot" aria-label={`Bannière ${k + 1} : ${x.title}`} aria-current={k === i} onClick={() => go(k)}><span /></button>
          ))}
          <button type="button" className="arrow" aria-label="Bannière suivante" onClick={() => go(i + 1)}>›</button>
        </div>
      )}
    </section>
  );
}

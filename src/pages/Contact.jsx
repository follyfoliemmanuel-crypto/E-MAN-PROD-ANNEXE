// Nous trouver : seules les informations renseignées dans content/annexe.js sont affichées.
import React from 'react';
import { ANNEXE } from '../content/annexe.js';

export function Contact() {
  return (
    <div>
      <section className="pageHead">
        <div className="wrap">
          <p className="kicker">{ANNEXE.name}</p>
          <h1>Nous trouver</h1>
          <p className="lead">L’annexe E-MAN PROD vous accueille à Agbavi, quartier Yésuvito. Écrivez-nous sur WhatsApp avant de passer si vous le souhaitez.</p>
        </div>
      </section>
      <section>
        <div className="wrap infos">
          <div className="info"><h2>Adresse</h2><p>{ANNEXE.address}{ANNEXE.landmark && <><br />{ANNEXE.landmark}</>}</p></div>
          <div className="info"><h2>WhatsApp et appel</h2><p><a href={ANNEXE.whatsappLink} rel="noopener">{ANNEXE.whatsapp}</a></p></div>
          <div className="info"><h2>Horaires</h2><p>{ANNEXE.hours || 'Demandez-nous sur WhatsApp les horaires du jour.'}</p></div>
          <div className="info"><h2>Le siège</h2><p>{ANNEXE.siege.name}<br /><a href={ANNEXE.siege.site}>emanprod.com</a></p></div>
          <div className="actions wide">
            <a className="btn red" href={ANNEXE.whatsappLink} rel="noopener">Écrire sur WhatsApp</a>
            <a className="btn line" href={ANNEXE.mapsLink} rel="noopener">Ouvrir l’itinéraire</a>
          </div>
        </div>
      </section>
    </div>
  );
}

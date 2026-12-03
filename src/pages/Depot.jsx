// Déposer des fichiers. Tant que le serveur de réception n'est pas en service (ANNEXE.depotOpen),
// la page le dit clairement : jamais de formulaire qui ferait croire à un envoi.
import React from 'react';
import { ANNEXE } from '../content/annexe.js';
import { DepotQr } from '../components/DepotQr.jsx';

export function Depot({ qrCode = null }) {
  return (
    <div>
      <section className="pageHead">
        <div className="wrap">
          <p className="kicker">Sans compte, en une minute</p>
          <h1>Déposer des fichiers</h1>
          <p className="lead">Votre nom, l’intitulé de votre demande et vos documents ou photos : l’équipe s’occupe du reste et vous recevez une référence à présenter à l’accueil.</p>
        </div>
      </section>
      <section>
        <div className="wrap split">
          <div className="card closed" role="status">
            {qrCode && <p className="pill">Point de dépôt {qrCode}</p>}
            <h2>Le dépôt en ligne ouvre très prochainement</h2>
            <p>En attendant, envoyez vos fichiers sur WhatsApp ou apportez-les à l’annexe d’Agbavi. L’équipe vous répond pour le format, la quantité et le prix.</p>
            <div className="actions">
              <a className="btn red" href={ANNEXE.whatsappLink} rel="noopener">Envoyer sur WhatsApp</a>
              <a className="btn line" href="/nous-trouver">Adresse de l’annexe</a>
            </div>
          </div>
          <aside className="side">
            <div className="note">
              <h2>Bientôt, ici</h2>
              <ul>
                <li>Aucun compte ni mot de passe.</li>
                <li>Vos fichiers visibles seulement par l’équipe de l’annexe.</li>
                <li>Une référence à présenter à l’accueil, qui ne donne accès à aucun fichier.</li>
              </ul>
            </div>
            <div className="qrNote">
              <span className="qrBox"><DepotQr size={84} /></span>
              <p>Ce QR code mènera à cette page. <a href="/qr-code">En savoir plus</a></p>
            </div>
          </aside>
        </div>
      </section>
    </div>
  );
}

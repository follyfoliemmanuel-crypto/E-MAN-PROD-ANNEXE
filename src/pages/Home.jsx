// Fichier généré par scripts de conception (balisage validé dans la maquette). Le modifier directement est possible.
import React from 'react';
import { Banners } from '../components/Banners.jsx';

export function Home() {
  return (
<div>
  <Banners />
  <section>
    <div style={{ maxWidth: "1200px", margin: "0 auto", padding: "56px 24px 24px", display: "flex", flexWrap: "wrap", gap: "24px 48px", alignItems: "flex-end", justifyContent: "space-between" }}>
      <div style={{ flex: "1 1 520px", minWidth: "0" }}>
        <h2 style={{ margin: "0 0 10px", fontSize: "clamp(26px, 4vw, 34px)", lineHeight: "1.15", fontWeight: "800", color: "#0f1b3d" }}>L’atelier E-MAN PROD, près de chez vous à Agbavi</h2>
        <p style={{ margin: "0", fontSize: "18px", color: "#56607a", maxWidth: "60ch" }}>Impression, photocopie, bâches, autocollants, cartes de visite. Passez à l’annexe ou écrivez-nous : l’équipe vous accompagne pour le format, la quantité et le prix.</p>
      </div>
      <a href="/depot" style={{ font: "700 15px Inter, sans-serif", padding: "13px 20px", borderRadius: "12px", background: "#d3121c", color: "#fff", textDecoration: "none", display: "inline-block" }}>Déposer mes fichiers</a>
    </div>
  </section>
  <section>
    <div style={{ maxWidth: "1200px", margin: "0 auto", padding: "24px 24px 56px", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: "16px" }}>
      <a href="/depot" style={{ display: "flex", flexDirection: "column", gap: "8px", padding: "24px", border: "1px solid #e1e5ee", borderRadius: "16px", background: "#fff", color: "#121a3a", textDecoration: "none" }}>
      <span style={{ fontSize: "20px", fontWeight: "700", color: "#0f1b3d" }}>Déposer des fichiers</span>
      <span style={{ color: "#56607a", fontSize: "15px", flex: "1" }}>Sans compte : votre nom, votre demande, vos fichiers. Vous recevez une référence.</span>
      <span style={{ color: "#1e26c4", fontWeight: "600", fontSize: "15px" }}>Ouvrir le dépôt</span>
    </a>
      <a href="/services" style={{ display: "flex", flexDirection: "column", gap: "8px", padding: "24px", border: "1px solid #e1e5ee", borderRadius: "16px", background: "#fff", color: "#121a3a", textDecoration: "none" }}>
      <span style={{ fontSize: "20px", fontWeight: "700", color: "#0f1b3d" }}>Nos services</span>
      <span style={{ color: "#56607a", fontSize: "15px", flex: "1" }}>Ce que l’annexe imprime et réalise pour les particuliers, écoles et entreprises.</span>
      <span style={{ color: "#1e26c4", fontWeight: "600", fontSize: "15px" }}>Voir les services</span>
    </a>
      <a href="/qr-code" style={{ display: "flex", flexDirection: "column", gap: "8px", padding: "24px", border: "1px solid #e1e5ee", borderRadius: "16px", background: "#fff", color: "#121a3a", textDecoration: "none" }}>
      <span style={{ fontSize: "20px", fontWeight: "700", color: "#0f1b3d" }}>Dépôt par QR code</span>
      <span style={{ color: "#56607a", fontSize: "15px", flex: "1" }}>Sur place, scannez le QR code au comptoir et envoyez vos fichiers depuis votre téléphone.</span>
      <span style={{ color: "#1e26c4", fontWeight: "600", fontSize: "15px" }}>Comment ça marche</span>
    </a>
      <a href="/nous-trouver" style={{ display: "flex", flexDirection: "column", gap: "8px", padding: "24px", border: "1px solid #e1e5ee", borderRadius: "16px", background: "#fff", color: "#121a3a", textDecoration: "none" }}>
      <span style={{ fontSize: "20px", fontWeight: "700", color: "#0f1b3d" }}>Nous trouver</span>
      <span style={{ color: "#56607a", fontSize: "15px", flex: "1" }}>Adresse, WhatsApp et itinéraire vers l’annexe d’Agbavi.</span>
      <span style={{ color: "#1e26c4", fontWeight: "600", fontSize: "15px" }}>Adresse et contact</span>
    </a>
    </div>
  </section>
  <section style={{ background: "#f4f6fa" }}>
    <div style={{ maxWidth: "1200px", margin: "0 auto", padding: "56px 24px" }}>
      <h2 style={{ margin: "0 0 24px", fontSize: "28px", fontWeight: "800", color: "#0f1b3d" }}>Comment se passe une commande</h2>
      <ol style={{ margin: "0", padding: "0", listStyle: "none", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "16px" }}>
        <li style={{ background: "#fff", borderRadius: "14px", padding: "22px", display: "flex", flexDirection: "column", gap: "6px" }}><span style={{ width: "32px", height: "32px", borderRadius: "50%", background: "#0f1b3d", color: "#fff", fontWeight: "700", display: "inline-flex", alignItems: "center", justifyContent: "center", flex: "none" }}>1</span><strong style={{ fontSize: "17px" }}>Vous envoyez vos fichiers</strong><span style={{ color: "#56607a", fontSize: "15px" }}>En ligne, par le QR code ou directement à l’annexe.</span></li>
        <li style={{ background: "#fff", borderRadius: "14px", padding: "22px", display: "flex", flexDirection: "column", gap: "6px" }}><span style={{ width: "32px", height: "32px", borderRadius: "50%", background: "#0f1b3d", color: "#fff", fontWeight: "700", display: "inline-flex", alignItems: "center", justifyContent: "center", flex: "none" }}>2</span><strong style={{ fontSize: "17px" }}>L’équipe vous répond</strong><span style={{ color: "#56607a", fontSize: "15px" }}>Format, quantité, finition et prix sont vus avec vous.</span></li>
        <li style={{ background: "#fff", borderRadius: "14px", padding: "22px", display: "flex", flexDirection: "column", gap: "6px" }}><span style={{ width: "32px", height: "32px", borderRadius: "50%", background: "#0f1b3d", color: "#fff", fontWeight: "700", display: "inline-flex", alignItems: "center", justifyContent: "center", flex: "none" }}>3</span><strong style={{ fontSize: "17px" }}>Vous récupérez votre travail</strong><span style={{ color: "#56607a", fontSize: "15px" }}>À l’annexe d’Agbavi, à Yésuvito.</span></li>
      </ol>
    </div>
  </section>
</div>
  );
}

// Fichier généré par scripts de conception (balisage validé dans la maquette). Le modifier directement est possible.
import React from 'react';
import { DepotQr } from '../components/DepotQr.jsx';

export function QrPage() {
  return (
<div>
  <section style={{ background: "#f4f6fa", borderBottom: "1px solid #e1e5ee" }}>
    <div style={{ maxWidth: "1200px", margin: "0 auto", padding: "44px 24px 40px" }}>
      <p style={{ margin: "0 0 8px", fontWeight: "600", color: "#1e26c4", fontSize: "14px" }}>Sur place, depuis votre téléphone</p>
      <h1 style={{ margin: "0 0 10px", fontSize: "clamp(30px, 5vw, 40px)", lineHeight: "1.1", fontWeight: "800", letterSpacing: "-0.01em", color: "#0f1b3d" }}>Dépôt par QR code</h1>
      <p style={{ margin: "0", fontSize: "18px", color: "#56607a", maxWidth: "62ch" }}>Au comptoir de l’annexe, un QR code ouvre la page de dépôt sur votre téléphone. Pas besoin d’installer une application.</p>
    </div>
  </section>
  <section>
    <div style={{ maxWidth: "1200px", margin: "0 auto", padding: "48px 24px 56px", display: "flex", flexWrap: "wrap", gap: "48px", alignItems: "center" }}>
      <div style={{ flex: "1 1 420px", minWidth: "0" }}>
        <ol style={{ margin: "0", padding: "0", listStyle: "none", display: "flex", flexDirection: "column", gap: "20px" }}>
          <li style={{ display: "flex", gap: "14px", alignItems: "flex-start" }}><span style={{ width: "32px", height: "32px", borderRadius: "50%", background: "#0f1b3d", color: "#fff", fontWeight: "700", display: "inline-flex", alignItems: "center", justifyContent: "center", flex: "none" }}>1</span><span><strong style={{ display: "block", fontSize: "17px" }}>Scannez le QR code</strong><span style={{ color: "#56607a", fontSize: "15px" }}>Avec l’appareil photo de votre téléphone, au comptoir ou sur l’affiche de l’annexe.</span></span></li>
          <li style={{ display: "flex", gap: "14px", alignItems: "flex-start" }}><span style={{ width: "32px", height: "32px", borderRadius: "50%", background: "#0f1b3d", color: "#fff", fontWeight: "700", display: "inline-flex", alignItems: "center", justifyContent: "center", flex: "none" }}>2</span><span><strong style={{ display: "block", fontSize: "17px" }}>Remplissez le formulaire</strong><span style={{ color: "#56607a", fontSize: "15px" }}>Votre nom, l’intitulé de la demande, puis vos fichiers ou des photos prises sur le moment.</span></span></li>
          <li style={{ display: "flex", gap: "14px", alignItems: "flex-start" }}><span style={{ width: "32px", height: "32px", borderRadius: "50%", background: "#0f1b3d", color: "#fff", fontWeight: "700", display: "inline-flex", alignItems: "center", justifyContent: "center", flex: "none" }}>3</span><span><strong style={{ display: "block", fontSize: "17px" }}>Montrez votre référence</strong><span style={{ color: "#56607a", fontSize: "15px" }}>À l’accueil, l’équipe retrouve aussitôt votre demande.</span></span></li>
        </ol>
        <div style={{ marginTop: "28px", padding: "18px 20px", borderRadius: "14px", background: "#f4f6fa" }}>
          <p style={{ margin: "0 0 4px", fontWeight: "600" }}>Le QR code ne fonctionne pas ? Saisissez l’adresse :</p>
          <p style={{ margin: "0", fontSize: "22px", fontWeight: "800", color: "#0f1b3d", overflowWrap: "anywhere" }}>annexe.emanprod.com/depot</p>
        </div>
      </div>
      <div style={{ flex: "0 1 380px", minWidth: "0", margin: "0 auto", background: "#fff", border: "1px solid #e1e5ee", borderRadius: "20px", padding: "28px", textAlign: "center", boxShadow: "0 16px 40px -20px rgba(15,27,61,.3)" }}>
        <p style={{ margin: "0 0 4px", fontSize: "13px", fontWeight: "700", color: "#d3121c" }}>PASSEZ VOTRE COMMANDE FACILEMENT</p>
        <p style={{ margin: "0 0 16px", fontWeight: "600" }}>Scannez pour envoyer vos fichiers</p>
        <div style={{ display: "inline-block", padding: "10px", border: "1px solid #e1e5ee", borderRadius: "14px", lineHeight: "0" }}><DepotQr /></div>
        <p style={{ margin: "14px 0 0", fontSize: "14px", color: "#56607a" }}>Pas de caméra ? annexe.emanprod.com/depot</p>
      </div>
    </div>
  </section>
  <section style={{ background: "#f4f6fa" }}>
    <div style={{ maxWidth: "1200px", margin: "0 auto", padding: "36px 24px", display: "flex", flexWrap: "wrap", gap: "16px 32px", alignItems: "center", justifyContent: "space-between" }}>
      <p style={{ margin: "0", fontSize: "18px", color: "#121a3a" }}>Pas sur place ? La même page de dépôt est disponible ici.</p>
      <a href="/depot" style={{ font: "700 15px Inter, sans-serif", padding: "13px 20px", borderRadius: "12px", background: "#d3121c", color: "#fff", textDecoration: "none", display: "inline-block" }}>Déposer mes fichiers</a>
    </div>
  </section>
</div>
  );
}

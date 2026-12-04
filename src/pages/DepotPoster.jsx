// Affiche imprimable du QR code de dépôt : /depot/affiche?format=a4|a5|carre (ou &w=&h= en mm).
// Page autonome : ni menu ni pied de page ; la barre d'outils disparaît à l'impression.
import React, { useEffect, useMemo, useState } from 'react';
import { Printer, Download } from 'lucide-react';
import { FORMATS, formatSize, posterSvg, posterPdfBlob, download, DEPOT_URL_TEXT } from '../lib/qrPoster.js';

export function DepotPoster() {
  const params = new URLSearchParams(window.location.search);
  const [format, setFormat] = useState(FORMATS[params.get('format')] ? params.get('format') : params.get('w') ? 'perso' : 'a4');
  const [custom, setCustom] = useState({ w: params.get('w') || 300, h: params.get('h') || 420 });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const size = formatSize(format, custom.w, custom.h);
  const built = useMemo(() => {
    try { return { svg: posterSvg(size.w, size.h) }; } catch (e) { return { svg: '', err: e.message }; }
  }, [size.w, size.h]);
  const svg = built.svg;

  // Taille de la page d'impression = taille de l'affiche, sans marge (pages nommées de style.css :
  // la politique de sécurité interdit les styles ajoutés à la volée). Format personnalisé : le PDF
  // a la taille exacte ; à l'impression directe, choisir le format du papier dans la fenêtre.
  useEffect(() => {
    if (params.get('print') !== '1' || !svg) return undefined;
    const t = setTimeout(() => (document.fonts?.ready || Promise.resolve()).then(() => window.print()), 400);
    return () => clearTimeout(t);
  }, [svg]); // eslint-disable-line react-hooks/exhaustive-deps

  async function pdf() {
    setBusy(true);
    setError('');
    try { download(await posterPdfBlob(size.w, size.h), `affiche-qr-eman-prod-annexe-${format === 'perso' ? `${size.w}x${size.h}mm` : format}.pdf`); }
    catch (e) { setError(`PDF impossible à créer : ${e.message}`); }
    finally { setBusy(false); }
  }

  return (
    <div className="poster">
      <div className="posterTools noPrint">
        <label className="field"><span className="fieldLabel">Format</span>
          <select value={format} onChange={(e) => setFormat(e.target.value)}>
            {Object.entries(FORMATS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}
            <option value="perso">Personnalisé</option>
          </select>
        </label>
        {format === 'perso' && (
          <>
            <label className="field"><span className="fieldLabel">Largeur (mm)</span><input type="number" min={80} max={1000} value={custom.w} onChange={(e) => setCustom((c) => ({ ...c, w: e.target.value }))} /></label>
            <label className="field"><span className="fieldLabel">Hauteur (mm)</span><input type="number" min={80} max={1000} value={custom.h} onChange={(e) => setCustom((c) => ({ ...c, h: e.target.value }))} /></label>
          </>
        )}
        <button type="button" className="btn btnPrimary btnSmall" onClick={() => window.print()} disabled={!svg}><Printer size={16} aria-hidden="true" /> Imprimer</button>
        <button type="button" className="btn btnGhost btnSmall" onClick={pdf} disabled={!svg || busy}><Download size={16} aria-hidden="true" /> {busy ? 'PDF…' : 'Télécharger le PDF'}</button>
        <p className="hint">Dans la fenêtre d’impression : taille réelle (100 %), sans marges.{format === 'perso' ? ' Format personnalisé : choisissez le papier dans la fenêtre d’impression, ou téléchargez le PDF (taille exacte).' : ''} Adresse encodée : {DEPOT_URL_TEXT}</p>
        {(error || built.err) && <p className="formError" role="alert">{error || built.err}</p>}
      </div>
      {svg && <div className={`posterSheet page-${FORMATS[format] ? format : 'perso'}`} style={{ width: `${size.w}mm`, height: `${size.h}mm` }} dangerouslySetInnerHTML={{ __html: svg }} />}
    </div>
  );
}

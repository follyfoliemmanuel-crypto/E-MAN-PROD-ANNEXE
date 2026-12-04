// Administration du dépôt par QR code : support à imprimer, lien permanent, activation,
// limites, durée de conservation des fichiers, catégories et options du formulaire.
import React, { useEffect, useMemo, useState } from 'react';
import { Download, Printer, Copy, ExternalLink, Share2, Plus, Trash2, ChevronUp, ChevronDown, RefreshCw } from 'lucide-react';
import { depotApi } from '../lib/depotApi.js';
import { DEPOT_BOUNDS } from '../content/depot.js';
import { DEPOT_URL, DEPOT_URL_TEXT, FORMATS, qrSvgString, qrPngBlob, posterSvg, posterPdfBlob, download } from '../lib/qrPoster.js';
import { useConfirm } from './ui.jsx';

const FIELD_TYPES = { select: 'Liste de choix', number: 'Nombre', text: 'Texte libre' };

export function DepotAdmin({ notify }) {
  const confirm = useConfirm();
  const [cfg, setCfg] = useState(null);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [posterFormat, setPosterFormat] = useState('a4');
  const [test, setTest] = useState(null);
  useEffect(() => { depotApi.admin().then((c) => { setCfg(c); setDraft(structuredClone(c)); }).catch((e) => setError(e.message)); }, []);
  const qr = useMemo(() => { try { return qrSvgString(DEPOT_URL, { size: 220 }); } catch (e) { return ''; } }, [cfg?.qr_version]); // eslint-disable-line react-hooks/exhaustive-deps
  const poster = useMemo(() => { try { const f = FORMATS[posterFormat]; return posterSvg(f.w, f.h); } catch { return ''; } }, [posterFormat]);
  if (error) return <p className="formError" role="alert">{error}</p>;
  if (!cfg || !draft) return <p className="muted">Chargement…</p>;
  const dirty = JSON.stringify(draft) !== JSON.stringify(cfg);

  async function save(extra = {}) {
    setBusy('save');
    try {
      const next = await depotApi.save({
        enabled: draft.enabled, max_files: Number(draft.max_files), max_file_mb: Number(draft.max_file_mb),
        retention_days: Number(draft.retention_days), categories: draft.categories, ...extra,
      });
      setCfg(next); setDraft(structuredClone(next));
      notify(extra.regenerate_qr ? 'QR code régénéré (même adresse, les affiches déjà imprimées restent valables).' : 'Réglages du dépôt enregistrés.');
    } catch (e) { notify(e.message, 'error'); } finally { setBusy(''); }
  }
  async function toggleEnabled() {
    if (draft.enabled && !(await confirm({ title: 'Fermer le dépôt public ?', text: 'Le formulaire affichera « momentanément fermé ». Le lien et le QR code restent les mêmes : ils fonctionneront de nouveau dès la réouverture.', confirm: 'Fermer le dépôt', danger: true }))) return;
    setDraft((d) => ({ ...d, enabled: !d.enabled }));
  }
  async function copyLink() {
    try { await navigator.clipboard.writeText(DEPOT_URL); notify('Lien copié.'); } catch { notify(`Copiez ce lien : ${DEPOT_URL}`); }
  }
  async function share() {
    if (navigator.share) { try { await navigator.share({ title: 'E-MAN PROD Annexe : envoyez vos fichiers', text: 'Envoyez vos fichiers à imprimer à l’annexe E-MAN PROD d’Agbavi :', url: DEPOT_URL }); } catch { /* partage annulé */ } }
    else copyLink();
  }
  async function png() {
    setBusy('png');
    try { download(await qrPngBlob(DEPOT_URL), 'qr-code-depot-eman-prod-annexe.png'); } catch (e) { notify(`QR code impossible à créer : ${e.message}`, 'error'); } finally { setBusy(''); }
  }
  function svg() {
    try { download(new Blob([qrSvgString(DEPOT_URL)], { type: 'image/svg+xml' }), 'qr-code-depot-eman-prod-annexe.svg'); } catch (e) { notify(`QR code impossible à créer : ${e.message}`, 'error'); }
  }
  async function pdf() {
    setBusy('pdf');
    try { const f = FORMATS[posterFormat]; download(await posterPdfBlob(f.w, f.h), `affiche-qr-eman-prod-annexe-${posterFormat}.pdf`); } catch (e) { notify(`PDF impossible à créer : ${e.message}`, 'error'); } finally { setBusy(''); }
  }
  async function runTest() {
    setBusy('test'); setTest(null);
    try {
      const r = await depotApi.testUpload();
      if (r.ok) setTest({ ok: true, text: 'Envoi réussi : le stockage accepte les fichiers envoyés depuis ce site.' });
      else if (r.browser_status === 0) setTest({ ok: false, text: `Le navigateur n’a pas pu joindre le stockage. Cause la plus probable : la règle CORS du bucket n’autorise pas l’envoi (s3_put) depuis ${window.location.origin}. Voir docs/DEPOT-QR-CODE.md, « CORS du bucket ».` });
      else if (r.browser_status === 403) setTest({ ok: false, text: 'Le stockage a refusé la signature (403). Vérifiez la clé « signature » du stockage (droit d’écriture sur le bucket EMANANNEXE) dans Vercel. Voir docs/DEPOT-QR-CODE.md, « Test d’envoi ».' });
      else setTest({ ok: false, text: `Réponse inattendue du stockage (${r.browser_status}).` });
    } catch (e) { setTest({ ok: false, text: e.message }); } finally { setBusy(''); }
  }
  const printPoster = () => window.open(`/depot/affiche?format=${posterFormat}&print=1`, '_blank', 'noopener');
  const openPoster = () => window.open(`/depot/affiche?format=${posterFormat}`, '_blank', 'noopener');

  // Catégories et options
  const setCat = (i, patch) => setDraft((d) => ({ ...d, categories: d.categories.map((c, j) => (j === i ? { ...c, ...patch } : c)) }));
  const moveCat = (i, dir) => setDraft((d) => { const list = [...d.categories]; const [x] = list.splice(i, 1); list.splice(i + dir, 0, x); return { ...d, categories: list }; });
  const setField = (i, k, patch) => setCat(i, { fields: draft.categories[i].fields.map((f, j) => (j === k ? { ...f, ...patch } : f)) });
  async function setRequired(i, k, value) {
    if (value && !(await confirm({ title: 'Rendre cette option obligatoire ?', text: 'Le client ne pourra plus envoyer sa commande personnalisée sans la remplir. L’envoi rapide n’est pas concerné. À réserver aux informations vraiment indispensables.', confirm: 'Rendre obligatoire' }))) return;
    setField(i, k, { required: value });
  }

  return (
    <div className="depotAdmin">
      <section className="spaceBlock depotQr">
        <div className="depotQrCode" dangerouslySetInnerHTML={{ __html: qr }} />
        <div className="depotQrInfo">
          <h2 className="subTitle">QR code du dépôt de fichiers</h2>
          <p>Lien permanent : <a href={DEPOT_URL} target="_blank" rel="noreferrer"><strong>{DEPOT_URL_TEXT}</strong></a></p>
          <p className="hint">Le QR code et le lien mènent au même formulaire. Ils ne changent jamais : les affiches imprimées restent valables tant que le dépôt est ouvert.</p>
          <p>État : <span className={`tag ${cfg.enabled ? 'done' : 'off'}`}>{cfg.enabled ? 'Ouvert' : 'Fermé'}</span>{cfg.new_count > 0 && <> · <strong>{cfg.new_count}</strong> nouveau{cfg.new_count > 1 ? 'x' : ''} dépôt{cfg.new_count > 1 ? 's' : ''} à traiter</>}</p>
          <div className="formActions">
            <button type="button" className="btn btnGhost btnSmall" onClick={copyLink}><Copy size={15} aria-hidden="true" /> Copier le lien</button>
            <a className="btn btnGhost btnSmall" href={DEPOT_URL} target="_blank" rel="noreferrer"><ExternalLink size={15} aria-hidden="true" /> Ouvrir le formulaire</a>
            <button type="button" className="btn btnGhost btnSmall" onClick={share}><Share2 size={15} aria-hidden="true" /> Partager</button>
            <button type="button" className="btn btnGhost btnSmall" onClick={png} disabled={busy === 'png'}><Download size={15} aria-hidden="true" /> QR code PNG</button>
            <button type="button" className="btn btnGhost btnSmall" onClick={svg}><Download size={15} aria-hidden="true" /> QR code SVG</button>
            <button type="button" className="btn btnGhost btnSmall" onClick={() => save({ regenerate_qr: true })} disabled={Boolean(busy)}><RefreshCw size={15} aria-hidden="true" /> Régénérer</button>
          </div>
        </div>
      </section>

      <section className="spaceBlock">
        <h2 className="subTitle">Vérifier l’envoi des fichiers</h2>
        {cfg.upload_failures_24h > 0 && <p className="formError" role="alert">{cfg.upload_failures_24h} envoi{cfg.upload_failures_24h > 1 ? 's' : ''} de client{cfg.upload_failures_24h > 1 ? 's' : ''} n’{cfg.upload_failures_24h > 1 ? 'ont' : 'a'} pas pu atteindre le stockage ces dernières 24 h. Lancez le test ci-dessous.</p>}
        <p className="hint">Envoie un petit fichier de test depuis ce navigateur vers le stockage de l’annexe, exactement comme un client, puis l’efface.</p>
        <div className="formActions"><button type="button" className="btn btnGhost btnSmall" onClick={runTest} disabled={busy === 'test'}>{busy === 'test' ? 'Test en cours…' : 'Tester l’envoi'}</button></div>
        {test && <p className={test.ok ? 'hint' : 'formError'} role="status">{test.text}</p>}
      </section>

      <section className="spaceBlock">
        <h2 className="subTitle">Affiche à imprimer</h2>
        <div className="posterPick">
          <div className="posterThumb" style={{ aspectRatio: `${FORMATS[posterFormat].w} / ${FORMATS[posterFormat].h}` }} dangerouslySetInnerHTML={{ __html: poster }} />
          <div className="posterActions">
            <div className="depotCats" role="radiogroup" aria-label="Format de l’affiche">
              {Object.entries(FORMATS).map(([k, f]) => <button type="button" key={k} role="radio" aria-checked={posterFormat === k} className={`chip${posterFormat === k ? ' on' : ''}`} onClick={() => setPosterFormat(k)}>{f.label}</button>)}
            </div>
            <div className="formActions">
              <button type="button" className="btn btnPrimary btnSmall" onClick={printPoster}><Printer size={15} aria-hidden="true" /> Imprimer l’affiche</button>
              <button type="button" className="btn btnGhost btnSmall" onClick={pdf} disabled={busy === 'pdf'}><Download size={15} aria-hidden="true" /> {busy === 'pdf' ? 'PDF…' : 'PDF prêt à imprimer'}</button>
              <button type="button" className="btn btnGhost btnSmall" onClick={openPoster}><ExternalLink size={15} aria-hidden="true" /> Format personnalisé…</button>
            </div>
            <p className="hint">Imprimez en taille réelle (100 %). Le logo est placé au-dessus du code, jamais dessus : le code reste lisible.</p>
          </div>
        </div>
      </section>

      <section className="spaceBlock">
        <h2 className="subTitle">Réglages</h2>
        <div className="formGrid">
          <div className="field"><span className="fieldLabel">Dépôt public</span>
            <button type="button" className={`btn btnSmall ${draft.enabled ? 'btnGhost' : 'btnPrimary'}`} onClick={toggleEnabled}>{draft.enabled ? 'Ouvert : fermer le dépôt' : 'Fermé : ouvrir le dépôt'}</button>
          </div>
          <label className="field"><span className="fieldLabel">Fichiers par envoi (max {DEPOT_BOUNDS.max_files[1]})</span>
            <input type="number" min={DEPOT_BOUNDS.max_files[0]} max={DEPOT_BOUNDS.max_files[1]} value={draft.max_files} onChange={(e) => setDraft((d) => ({ ...d, max_files: e.target.value }))} /></label>
          <label className="field"><span className="fieldLabel">Taille par fichier, en Mo (max {DEPOT_BOUNDS.max_file_mb[1]})</span>
            <input type="number" min={DEPOT_BOUNDS.max_file_mb[0]} max={DEPOT_BOUNDS.max_file_mb[1]} value={draft.max_file_mb} onChange={(e) => setDraft((d) => ({ ...d, max_file_mb: e.target.value }))} /></label>
          <label className="field"><span className="fieldLabel">Conservation des fichiers après la fin (jours)</span>
            <input type="number" min={DEPOT_BOUNDS.retention_days[0]} max={DEPOT_BOUNDS.retention_days[1]} value={draft.retention_days} onChange={(e) => setDraft((d) => ({ ...d, retention_days: e.target.value }))} /></label>
        </div>
        <p className="hint">Les fichiers d’un dépôt sont effacés du stockage de l’annexe (Backblaze) ce nombre de jours après que la commande est clôturée ou annulée. Jamais ceux d’une commande nouvelle, en cours ou en attente. La commande et son historique sont conservés.</p>
      </section>

      <section className="spaceBlock">
        <h2 className="subTitle">Catégories et options du formulaire</h2>
        <p className="hint">Proposées dans « Personnaliser ma commande ». Toutes les options sont facultatives pour le client, sauf celles que vous rendez obligatoires vous-même.</p>
        <div className="catEditor">
          {draft.categories.map((c, i) => (
            <fieldset key={i} className={`catCard${c.active ? '' : ' off'}`}>
              <legend className="sr">Catégorie {c.name}</legend>
              <div className="catHead">
                <input aria-label="Nom de la catégorie" maxLength={60} value={c.name} onChange={(e) => setCat(i, { name: e.target.value })} />
                <label className="check"><input type="checkbox" checked={c.active} onChange={(e) => setCat(i, { active: e.target.checked })} /> Proposée</label>
                <button type="button" className="iconBtn" onClick={() => moveCat(i, -1)} disabled={i === 0} aria-label={`Monter ${c.name}`}><ChevronUp size={16} aria-hidden="true" /></button>
                <button type="button" className="iconBtn" onClick={() => moveCat(i, 1)} disabled={i === draft.categories.length - 1} aria-label={`Descendre ${c.name}`}><ChevronDown size={16} aria-hidden="true" /></button>
                <button type="button" className="iconBtn" aria-label={`Supprimer la catégorie ${c.name}`} onClick={async () => {
                  if (await confirm({ title: `Supprimer « ${c.name} » ?`, text: 'Les commandes déjà reçues gardent leur catégorie. Pensez à enregistrer ensuite.', confirm: 'Supprimer', danger: true })) setDraft((d) => ({ ...d, categories: d.categories.filter((_, j) => j !== i) }));
                }}><Trash2 size={16} aria-hidden="true" /></button>
              </div>
              {c.fields.map((f, k) => (
                <div key={k} className="fieldEdit">
                  <input aria-label="Nom de l’option" maxLength={60} value={f.label} onChange={(e) => setField(i, k, { label: e.target.value })} />
                  <select aria-label={`Type de « ${f.label} »`} value={f.type} onChange={(e) => setField(i, k, { type: e.target.value, ...(e.target.value === 'select' && !f.options?.length ? { options: [] } : {}) })}>
                    {Object.entries(FIELD_TYPES).map(([t, l]) => <option key={t} value={t}>{l}</option>)}
                  </select>
                  {f.type === 'select' && <input aria-label={`Choix de « ${f.label} » (séparés par des virgules)`} placeholder="Choix, séparés par des virgules" value={(f.options || []).join(', ')} onChange={(e) => setField(i, k, { options: e.target.value.split(',').map((x) => x.trimStart()) })} onBlur={(e) => setField(i, k, { options: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />}
                  {f.type === 'number' && <input aria-label={`Unité de « ${f.label} »`} placeholder="Unité (cm, ex.)" maxLength={12} value={f.unit || ''} onChange={(e) => setField(i, k, { unit: e.target.value })} />}
                  {f.type === 'text' && <span />}
                  <label className="check"><input type="checkbox" checked={f.required} onChange={(e) => setRequired(i, k, e.target.checked)} /> Obligatoire</label>
                  <button type="button" className="iconBtn" onClick={() => setCat(i, { fields: c.fields.filter((_, j) => j !== k) })} aria-label={`Retirer l’option ${f.label}`}><Trash2 size={16} aria-hidden="true" /></button>
                </div>
              ))}
              <button type="button" className="linkBtn" disabled={c.fields.length >= DEPOT_BOUNDS.fields} onClick={() => setCat(i, { fields: [...c.fields, { id: '', label: 'Nouvelle option', type: 'select', options: ['Choix 1', 'Choix 2'], required: false }] })}><Plus size={14} aria-hidden="true" /> Ajouter une option</button>
            </fieldset>
          ))}
        </div>
        <button type="button" className="btn btnGhost btnSmall" disabled={draft.categories.length >= DEPOT_BOUNDS.categories} onClick={() => setDraft((d) => ({ ...d, categories: [...d.categories, { id: '', name: 'Nouvelle catégorie', active: true, fields: [] }] }))}><Plus size={15} aria-hidden="true" /> Ajouter une catégorie</button>
      </section>

      <div className="stickySave">
        <button type="button" className="btn btnPrimary" onClick={() => save()} disabled={!dirty || Boolean(busy)}>{busy === 'save' ? 'Enregistrement…' : 'Enregistrer les réglages'}</button>
        {dirty && <button type="button" className="btn btnGhost" onClick={() => setDraft(structuredClone(cfg))}>Annuler les changements</button>}
      </div>
    </div>
  );
}

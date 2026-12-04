// Commande reçue par le dépôt public (QR code) : blocs de la fiche commande pour l'équipe.
// - la demande du client, telle que reçue (jamais modifiée) ;
// - les caractéristiques complétées par l'équipe (chaque changement est historisé) ;
// - les fichiers : aperçu, impression (seul ou groupé) et téléchargement.
import React, { useEffect, useState } from 'react';
import { Eye, Printer, Download, X, Plus, Trash2, FileText, FileImage, File as FileIcon, Copy } from 'lucide-react';
import { formatDate, updateSpecs, openFile } from '../lib/depotApi.js';
import { printFile, printTogether, previewUrl, printable, isPdf, isImg, VIEW_MAX } from '../lib/print.js';

const size = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1).replace('.', ',')} Mo` : `${Math.max(1, Math.round(b / 1024))} Ko`);
const dateTime = (d) => new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

/** Ce que le client a envoyé : affiché tel quel, distinct de ce que l'équipe complète. */
export function DepotRequest({ order: o }) {
  const r = o.request_details || {};
  const contact = [r.contact?.name, r.contact?.phone].filter(Boolean).join(' · ');
  return (
    <div className="recordBlock depotRequest">
      <h3 className="blockTitle">Demande du client <span className="muted">(telle que reçue, non modifiable)</span></h3>
      <dl className="specList">
        <dt>Reçue</dt><dd>{r.received_at ? dateTime(r.received_at) : formatDate(o.created_at)} · {r.mode === 'detaille' ? 'envoi personnalisé' : 'envoi rapide'} · dépôt public (QR code / lien)</dd>
        <dt>Message</dt><dd>{r.message || <span className="muted">Aucun message : le client préfère expliquer au comptoir.</span>}</dd>
        {r.category && <><dt>Catégorie</dt><dd>{r.category.name}</dd></>}
        {(r.options_labels || []).map(([label, value]) => <React.Fragment key={label}><dt>{label}</dt><dd>{value}</dd></React.Fragment>)}
        {r.mode === 'detaille' && !(r.options_labels || []).length && <><dt>Options</dt><dd className="muted">Aucune précisée</dd></>}
        <dt>Contact</dt><dd>{contact || <span className="muted">Non renseigné (client présent à l’annexe)</span>}</dd>
      </dl>
    </div>
  );
}

/** Caractéristiques de la commande, complétées ou corrigées par l'équipe. */
export function WorkSpecs({ order: o, notify, onSaved, disabled }) {
  const fromClient = () => (o.request_details?.category ? [['Catégorie', o.request_details.category.name]] : []).concat(o.request_details?.options_labels || []);
  const initial = () => Object.entries(o.work_specs || {});
  const [rows, setRows] = useState(initial);
  const [busy, setBusy] = useState(false);
  useEffect(() => setRows(initial()), [o.work_specs]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(Object.fromEntries(rows.filter(([k]) => k.trim()))) !== JSON.stringify(o.work_specs || {});
  const set = (i, j) => (e) => setRows((r) => r.map((row, k) => (k === i ? (j === 0 ? [e.target.value, row[1]] : [row[0], e.target.value]) : row)));
  async function save() {
    const clean = rows.map(([k, v]) => [k.trim().slice(0, 40), String(v).trim().slice(0, 300)]).filter(([k]) => k);
    const keys = clean.map(([k]) => k.toLowerCase());
    if (new Set(keys).size !== keys.length) return notify('Deux caractéristiques portent le même nom.', 'error');
    setBusy(true);
    try {
      await updateSpecs(o.reference, Object.fromEntries(clean));
      notify('Caractéristiques enregistrées (inscrites dans l’historique).');
      onSaved();
    } catch (err) { notify(err.message, 'error'); } finally { setBusy(false); }
  }
  const missing = ['Quantité', 'Format', 'Couleur'].filter((k) => !rows.some(([key, v]) => key.toLowerCase().startsWith(k.toLowerCase().slice(0, 5)) && String(v).trim()));
  return (
    <div className="recordBlock">
      <h3 className="blockTitle">Caractéristiques de la commande <span className="muted">(complétées par l’équipe)</span></h3>
      {missing.length > 0 && <p className="hint">À préciser avec le client si besoin : {missing.join(', ').toLowerCase()}. Une demande incomplète n’est jamais refusée pour autant.</p>}
      {rows.length === 0 && <p className="muted">Rien de renseigné pour l’instant.</p>}
      <div className="specRows">
        {rows.map(([k, v], i) => (
          <div className="specRow" key={i}>
            <input aria-label="Caractéristique" placeholder="ex. Quantité" maxLength={40} value={k} onChange={set(i, 0)} disabled={disabled} />
            <input aria-label={`Valeur de ${k || 'la caractéristique'}`} placeholder="ex. 100 exemplaires" maxLength={300} value={v} onChange={set(i, 1)} disabled={disabled} />
            <button type="button" className="iconBtn" onClick={() => setRows((r) => r.filter((_, j) => j !== i))} disabled={disabled} aria-label={`Retirer ${k || 'cette ligne'}`}><Trash2 size={16} aria-hidden="true" /></button>
          </div>
        ))}
      </div>
      {!disabled && (
        <div className="formActions">
          <button type="button" className="btn btnGhost btnSmall" onClick={() => setRows((r) => [...r, ['', '']])} disabled={rows.length >= 30}><Plus size={15} aria-hidden="true" /> Ajouter une caractéristique</button>
          {fromClient().length > 0 && (
            <button type="button" className="btn btnGhost btnSmall" onClick={() => setRows((r) => {
              const have = new Set(r.map(([k]) => k.toLowerCase()));
              return [...r, ...fromClient().filter(([k]) => !have.has(k.toLowerCase())).map(([k, v]) => [k, v])];
            })}><Copy size={15} aria-hidden="true" /> Reprendre la demande du client</button>
          )}
          <button type="button" className="btn btnPrimary btnSmall" onClick={save} disabled={busy || !dirty}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button>
        </div>
      )}
    </div>
  );
}

const iconFor = (f) => (isImg(f) ? FileImage : isPdf(f) ? FileText : FileIcon);

/** Fichiers d'une commande : aperçu, impression, téléchargement ; impression groupée. */
export function OrderFilesPanel({ order: o, notify }) {
  const files = o.files || [];
  const [picked, setPicked] = useState(() => new Set());
  const [view, setView] = useState(null); // { file, url }
  const [busy, setBusy] = useState('');
  useEffect(() => () => { if (view?.url) URL.revokeObjectURL(view.url); }, [view]);
  const toggle = (id) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  async function preview(f) {
    setBusy(`preview:${f.id}`);
    try {
      const url = await previewUrl(f);
      if (url) setView({ file: f, url });
      else await openFile(f.id, true);
    } catch { notify('Aperçu impossible : téléchargez le fichier.', 'error'); } finally { setBusy(''); }
  }
  async function print(f) {
    setBusy(`print:${f.id}`);
    try {
      const ok = await printFile(f);
      if (!ok) notify(`« ${f.original_name} » ne peut pas être imprimé depuis le site : téléchargez-le et ouvrez-le avec son logiciel.`, 'error');
    } catch { notify('Impression impossible : téléchargez le fichier et imprimez-le depuis votre ordinateur.', 'error'); } finally { setBusy(''); }
  }
  async function printPicked() {
    const list = files.filter((f) => picked.has(f.id));
    const direct = list.filter(printable);
    const others = list.filter((f) => !printable(f));
    setBusy('group');
    try {
      const r = direct.length ? await printTogether(direct, (i, n) => setBusy(`group:${i + 1}/${n}`)) : { added: 0, skipped: [] };
      const left = [...others, ...r.skipped];
      if (left.length) notify(`À imprimer séparément (format non imprimable ici) : ${left.map((f) => f.original_name).join(', ')}.`, r.added ? 'info' : 'error');
    } catch { notify('Impression groupée impossible : imprimez les fichiers un par un.', 'error'); } finally { setBusy(''); }
  }

  if (o.files_purged_at && !files.length) {
    return (
      <div className="recordBlock">
        <h3 className="blockTitle">Fichiers</h3>
        <p className="muted">Fichiers effacés automatiquement le {formatDate(o.files_purged_at)} (fin de la durée de conservation). La commande et son historique sont conservés.</p>
      </div>
    );
  }
  return (
    <div className="recordBlock orderFiles">
      <h3 className="blockTitle">Fichiers reçus ({files.length})</h3>
      {o.files_expire_at && !o.files_purged_at && <p className="hint">Effacement automatique des fichiers prévu le {formatDate(o.files_expire_at)} (commande terminée). Jamais avant.</p>}
      {!files.length ? <p className="muted">Aucun fichier.</p> : (
        <>
          <ul className="orderFileList">
            {files.map((f) => {
              const Icon = iconFor(f);
              return (
                <li key={f.id}>
                  <label className="check"><input type="checkbox" checked={picked.has(f.id)} onChange={() => toggle(f.id)} aria-label={`Sélectionner ${f.original_name}`} /></label>
                  <Icon size={18} aria-hidden="true" />
                  <span className="orderFileName"><strong>{f.original_name}</strong><small>{size(f.size_bytes)}{!printable(f) ? ' · à ouvrir avec son logiciel' : Number(f.size_bytes) > VIEW_MAX ? ' · gros fichier' : ''}</small></span>
                  <span className="orderFileActions">
                    {printable(f) && <button type="button" className="btn btnGhost btnSmall" onClick={() => preview(f)} disabled={Boolean(busy)}><Eye size={15} aria-hidden="true" /> {busy === `preview:${f.id}` ? '…' : 'Aperçu'}</button>}
                    {printable(f) && <button type="button" className="btn btnGhost btnSmall" onClick={() => print(f)} disabled={Boolean(busy)}><Printer size={15} aria-hidden="true" /> {busy === `print:${f.id}` ? '…' : 'Imprimer'}</button>}
                    <button type="button" className="btn btnGhost btnSmall" onClick={() => openFile(f.id).catch((e) => notify(e.message, 'error'))}><Download size={15} aria-hidden="true" /> Télécharger</button>
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="formActions">
            <button type="button" className="btn btnGhost btnSmall" onClick={() => setPicked(picked.size === files.length ? new Set() : new Set(files.map((f) => f.id)))}>{picked.size === files.length ? 'Tout désélectionner' : 'Tout sélectionner'}</button>
            <button type="button" className="btn btnPrimary btnSmall" onClick={printPicked} disabled={!picked.size || Boolean(busy)}>
              <Printer size={15} aria-hidden="true" /> {busy.startsWith('group') ? `Préparation ${busy.split(':')[1] || ''}…` : `Imprimer la sélection (${picked.size})`}
            </button>
          </div>
          <p className="hint">L’impression ouvre la fenêtre d’impression de votre navigateur : nombre de copies, format du papier, orientation, pages, couleur et mise à l’échelle s’y règlent. Word, Excel, PowerPoint et fichiers de graphiste : téléchargez-les et imprimez-les depuis leur logiciel (l’original n’est jamais modifié).</p>
        </>
      )}
      {view && (
        <div className="viewerSheet" role="dialog" aria-modal="true" aria-label={`Aperçu de ${view.file.original_name}`}>
          <div className="viewerBar">
            <strong>{view.file.original_name}</strong>
            <button type="button" className="btn btnGhost btnSmall" onClick={() => print(view.file)}><Printer size={15} aria-hidden="true" /> Imprimer</button>
            <button type="button" className="btn btnGhost btnSmall" onClick={() => openFile(view.file.id).catch((e) => notify(e.message, 'error'))}><Download size={15} aria-hidden="true" /> Télécharger</button>
            <button type="button" className="iconBtn" onClick={() => setView(null)} aria-label="Fermer l’aperçu"><X size={18} aria-hidden="true" /></button>
          </div>
          {isPdf(view.file)
            ? <iframe className="viewerFrame" src={view.url} title={`Aperçu de ${view.file.original_name}`} />
            : <div className="viewerImage"><img src={view.url} alt={view.file.original_name} /></div>}
        </div>
      )}
    </div>
  );
}

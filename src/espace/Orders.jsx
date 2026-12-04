// Commandes : tableau de bord, listes (classiques / QR), détail avec présence et changement de statut.
import React, { useEffect, useRef, useState } from 'react';
import { view, espace, api, fmtDate } from '../lib/api.js';
import { useEspace } from './Espace.jsx';
import { Field, Alert } from './Auth.jsx';
import { DepotRequest, WorkSpecs, OrderFilesPanel } from './DepotOrder.jsx';
import { addNote } from '../lib/depotApi.js';

export const STATUS = { recue: 'Reçue', prise_en_charge: 'Prise en charge', en_traitement: 'En traitement', en_attente_precisions: 'En attente (précisions du client)', traitee: 'Traitée', cloturee: 'Clôturée', annulee: 'Annulée' };
const ACTION_LABEL = { prise_en_charge: 'Prendre en charge', en_traitement: 'Passer en traitement', en_attente_precisions: 'Mettre en attente (précisions du client)', traitee: 'Marquer traitée', cloturee: 'Clôturer', annulee: 'Annuler la commande' };
export const Status = ({ s }) => <span className={`status s-${s}`}>{STATUS[s] || s}</span>;

function useLoad(fn, deps = []) {
  const [state, set] = useState({ data: null, error: '' });
  const load = () => fn().then((data) => set({ data, error: '' })).catch((e) => set((s) => ({ data: s.data, error: e.message })));
  useEffect(() => { load(); }, deps);
  return [state.data, state.error, load];
}

export function Dashboard() {
  const { me, can } = useEspace();
  const [data, error] = useLoad(() => view('dashboard'));
  const count = (kind, statuses) => (data?.counts || []).filter((c) => c.kind === kind && statuses.includes(c.status)).reduce((a, c) => a + c.n, 0);
  return (
    <div className="stackLg">
      <header className="espaceHead"><h1>Bonjour {me.full_name.split(' ')[0]}</h1><p className="muted">{me.role.name}</p></header>
      <Alert error={error} />
      {can('orders.read') && data && (
        <>
          <div className="tiles">
            <a className="tile" href="/espace/commandes?status=recue"><strong>{count('classique', ['recue'])}</strong><span>commandes classiques à prendre en charge</span></a>
            <a className="tile" href="/espace/commandes-qr?status=recue"><strong>{count('qr', ['recue'])}</strong><span>commandes QR à prendre en charge</span></a>
            <a className="tile" href="/espace/commandes?open=1"><strong>{count('classique', ['prise_en_charge', 'en_traitement', 'en_attente_precisions', 'traitee']) + count('qr', ['prise_en_charge', 'en_traitement', 'en_attente_precisions', 'traitee'])}</strong><span>en cours</span></a>
          </div>
          <section className="panel">
            <h2>Dernières commandes ouvertes</h2>
            {data.recent.length ? (
              <table className="list">
                <thead><tr><th>Référence</th><th>Objet</th><th>Origine</th><th>Statut</th><th>Reçue</th></tr></thead>
                <tbody>{data.recent.map((o) => (
                  <tr key={o.reference}><td><a href={`/espace/commande/${o.reference}`}>{o.reference}</a></td><td>{o.title}</td><td>{o.kind === 'qr' ? 'QR code' : 'Classique'}</td><td><Status s={o.status} /></td><td>{fmtDate(o.received_at)}</td></tr>
                ))}</tbody>
              </table>
            ) : <p className="muted">Aucune commande en cours.</p>}
          </section>
        </>
      )}
      {!can('orders.read') && <p className="muted">Votre rôle ne donne pas accès aux commandes.</p>}
    </div>
  );
}

function NewOrder({ onCreated }) {
  const { run } = useEspace();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ title: '', message: '', depositor_name: '', depositor_phone: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!open) return <button type="button" className="btn red" onClick={() => setOpen(true)}>Nouvelle commande au comptoir</button>;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { const r = await run(() => espace('order.create', f)); onCreated(r.reference); } catch (err) { if (!err.cancelled) setError(err.message); } finally { setBusy(false); }
  };
  return (
    <form className="panel stack" onSubmit={submit}>
      <h2>Nouvelle commande au comptoir</h2>
      <div className="grid2">
        <Field label="Nom du client" required value={f.depositor_name} onChange={set('depositor_name')} />
        <Field label="Téléphone (facultatif)" inputMode="tel" value={f.depositor_phone} onChange={set('depositor_phone')} />
      </div>
      <Field label="Objet" placeholder="ex. 200 cartes de visite recto-verso" required value={f.title} onChange={set('title')} />
      <label className="field"><span>Détails (facultatif)</span><textarea rows={3} value={f.message} onChange={set('message')} /></label>
      <Alert error={error} />
      <div className="actions"><button className="btn red" disabled={busy}>Enregistrer</button><button type="button" className="btn line" onClick={() => setOpen(false)}>Annuler</button></div>
    </form>
  );
}

export function Orders({ kind }) {
  const { can } = useEspace();
  const params = new URLSearchParams(window.location.search);
  const [status, setStatus] = useState(params.get('status') || (params.get('open') ? 'ouvertes' : ''));
  const [q, setQ] = useState('');
  const [data, error, load] = useLoad(() => view('orders', { kind, status: status === 'ouvertes' ? '' : status, open: status === 'ouvertes' ? '1' : '', q }), [status]);
  // Rafraîchi toutes les 30 s : nouvelles commandes et « ouverte par … » des collègues.
  useEffect(() => { const t = setInterval(load, 30000); return () => clearInterval(t); }, [status, q]);
  return (
    <div className="stackLg">
      <header className="espaceHead row">
        <div><h1>{kind === 'qr' ? 'Commandes QR' : 'Commandes'}</h1><p className="muted">{kind === 'qr' ? 'Fichiers déposés en scannant un QR code de l’annexe.' : 'Commandes passées en ligne, au comptoir ou transmises par le siège.'}</p></div>
        {kind === 'classique' && can('orders.process') && <NewOrder onCreated={(ref) => window.location.assign(`/espace/commande/${ref}`)} />}
      </header>
      <form className="filters" onSubmit={(e) => { e.preventDefault(); load(); }}>
        <label className="field inline"><span>Statut</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Toutes</option><option value="ouvertes">En cours (non clôturées)</option>
            {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="field inline grow"><span>Recherche</span><input type="search" placeholder="Référence, objet ou nom du client" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <button className="btn line">Rechercher</button>
      </form>
      <Alert error={error} />
      {data && (data.orders.length ? (
        <table className="list">
          <thead><tr><th>Référence</th><th>Objet</th><th>Client</th>{kind === 'qr' && <th>Fichiers</th>}<th>Statut</th><th>Reçue</th><th>Suivi</th></tr></thead>
          <tbody>{data.orders.map((o) => (
            <tr key={o.id} className={o.first_opened_at ? '' : 'unread'}>
              <td><a href={`/espace/commande/${o.reference}`}>{o.reference}</a>{!o.first_opened_at && <span className="newDot" title="Jamais ouverte">nouvelle</span>}</td>
              <td>{o.title}</td><td>{o.depositor || '—'}</td>{kind === 'qr' && <td>{o.files}</td>}
              <td><Status s={o.status} /></td><td>{fmtDate(o.received_at)}</td>
              <td className="small">{o.viewers.length ? <span className="viewing">Ouverte par {o.viewers.map((v) => v.full_name).join(', ')}</span> : o.assigned_to ? `Suivie par ${o.assigned_to}` : '—'}</td>
            </tr>
          ))}</tbody>
        </table>
      ) : <p className="panel muted">{kind === 'qr' ? 'Aucune commande QR pour l’instant. Elles apparaîtront ici dès que le dépôt en ligne sera ouvert.' : 'Aucune commande.'}</p>)}
    </div>
  );
}

/** Présence : « ouverte par … » tant que l'onglet est ouvert (signal toutes les 20 s). */
function usePresence(reference, enabled) {
  const tab = useRef(Math.random().toString(36).slice(2) + Date.now().toString(36));
  useEffect(() => {
    if (!enabled) return undefined;
    const t = tab.current;
    espace('presence.open', { ref: reference, tab: t }).catch(() => {});
    const beat = setInterval(() => espace('presence.beat', { ref: reference, tab: t }).catch(() => {}), 20000);
    const close = () => api('/api/v1/espace', { method: 'POST', body: { action: 'presence.close', tab: t }, keepalive: true }).catch(() => {});
    window.addEventListener('pagehide', close);
    return () => { clearInterval(beat); window.removeEventListener('pagehide', close); close(); };
  }, [reference, enabled]);
  return tab.current;
}

export function OrderDetail({ reference }) {
  const { can, run, me, notify } = useEspace();
  const [data, error, load] = useLoad(() => view('order', { ref: reference }), [reference]);
  usePresence(reference, can('orders.open'));
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [cancelling, setCancelling] = useState(false);
  useEffect(() => { const t = setInterval(load, 20000); return () => clearInterval(t); }, [reference]);
  if (!data) return <div className="stackLg"><a href="/espace/commandes">← Commandes</a><Alert error={error} />{!error && <p className="muted">Chargement…</p>}</div>;
  const { order: o, history, files, notes, viewers, next } = data;
  const others = viewers.filter((v) => v.id !== me.id);
  const go = async (to) => {
    setBusy(to); setErr('');
    try { await run(() => espace('order.status', { ref: reference, to, note: note || undefined })); setNote(''); setCancelling(false); await load(); } catch (e) { if (!e.cancelled) setErr(e.message); } finally { setBusy(''); }
  };
  return (
    <div className="stackLg">
      <a href={o.kind === 'qr' ? '/espace/commandes-qr' : '/espace/commandes'}>← {o.kind === 'qr' ? 'Commandes QR' : 'Commandes'}</a>
      <header className="espaceHead row">
        <div><p className="kicker">{o.reference} · {o.kind === 'qr' ? `QR code ${o.qr_label || ''}` : { comptoir: 'Comptoir', site: 'En ligne', siege: 'Transmise par le siège' }[o.channel]}</p><h1>{o.title}</h1></div>
        <Status s={o.status} />
      </header>
      {others.length > 0 && <p className="alert info">Ouverte en ce moment par {others.map((v) => v.full_name).join(', ')}.</p>}
      <div className="cols2">
        <div className="sg blocks">
          {o.request_details ? <DepotRequest order={o} /> : (
            <section className="panel stack">
              <h2>Demande</h2>
              {o.message ? <p className="message">{o.message}</p> : <p className="muted small">Pas de détail saisi.</p>}
            </section>
          )}
          <section className="panel stack">
            <dl className="facts">
              <dt>Client</dt><dd>{o.depositor_name || '—'}</dd>
              {o.depositor_phone && <><dt>Téléphone</dt><dd><a href={`tel:${o.depositor_phone.replace(/[^+0-9]/g, '')}`}>{o.depositor_phone}</a></dd></>}
              {o.depositor_email && <><dt>E-mail</dt><dd>{o.depositor_email}</dd></>}
              <dt>Reçue</dt><dd>{fmtDate(o.received_at)}</dd>
              <dt>Suivie par</dt><dd>{o.assigned_name || '—'}</dd>
            </dl>
          </section>
          <WorkSpecs order={o} notify={notify} onSaved={load} disabled={!can('orders.process') || ['cloturee', 'annulee'].includes(o.status)} />
          {can('files.download') ? <OrderFilesPanel order={{ ...o, files: files.filter((f) => !f.expired), files_expire_at: o.retention_until }} notify={notify} />
            : <div className="recordBlock"><h3 className="blockTitle">Fichiers ({files.length})</h3><p className="muted">Votre rôle ne permet pas d’ouvrir les fichiers.</p></div>}
          <Notes reference={reference} notes={notes} canWrite={can('orders.process')} onSaved={load} />
        </div>
        <section className="panel stack">
          <h2>Traitement</h2>
          {next.length ? (
            <div className="stack">
              {next.filter((s) => s !== 'annulee').map((s) => <button key={s} type="button" className="btn red" disabled={!!busy} onClick={() => go(s)}>{busy === s ? '…' : ACTION_LABEL[s]}</button>)}
              {next.includes('annulee') && (cancelling ? (
                <div className="stack">
                  <label className="field"><span>Motif de l’annulation</span><textarea rows={2} required value={note} onChange={(e) => setNote(e.target.value)} /></label>
                  <div className="actions"><button type="button" className="btn danger" disabled={!!busy || note.trim().length < 3} onClick={() => go('annulee')}>Confirmer l’annulation</button><button type="button" className="btn line" onClick={() => setCancelling(false)}>Retour</button></div>
                </div>
              ) : <button type="button" className="link danger" onClick={() => setCancelling(true)}>Annuler la commande…</button>)}
            </div>
          ) : <p className="muted">{['cloturee', 'annulee'].includes(o.status) ? 'Commande terminée.' : 'Votre rôle ne permet pas de faire avancer cette commande.'}</p>}
          <Alert error={err} />
          <h3>Historique</h3>
          <ol className="history">
            {history.map((h, i) => <li key={i}><Status s={h.to_status} /> <span className="small">{fmtDate(h.at)} · {h.actor_label || (h.actor_kind === 'systeme' ? 'Système' : '—')}</span>{h.note && <p className="small">{h.note}</p>}</li>)}
            {!history.length && <li className="muted small">Reçue le {fmtDate(o.received_at)}</li>}
          </ol>
        </section>
      </div>
    </div>
  );
}

/** Commentaires internes de l'équipe : jamais visibles du client, jamais modifiables. */
function Notes({ reference, notes, canWrite, onSaved }) {
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await addNote(reference, body); setBody(''); onSaved(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="recordBlock">
      <h3 className="blockTitle">Commentaires internes <span className="muted">(visibles de l’équipe seulement)</span></h3>
      {notes.length ? <ul className="noteList">{notes.map((n) => <li key={n.id}><span className="small muted">{n.author_label} · {fmtDate(n.created_at)}</span><p>{n.body}</p></li>)}</ul> : <p className="muted">Aucun commentaire.</p>}
      {canWrite && (
        <form className="stack" onSubmit={submit}>
          <label className="field"><span className="fieldLabel">Ajouter un commentaire</span><textarea rows={2} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} /></label>
          {error && <p className="formError" role="alert">{error}</p>}
          <div className="formActions"><button className="btn btnPrimary btnSmall" disabled={busy || !body.trim()}>{busy ? 'Enregistrement…' : 'Ajouter'}</button></div>
        </form>
      )}
    </div>
  );
}

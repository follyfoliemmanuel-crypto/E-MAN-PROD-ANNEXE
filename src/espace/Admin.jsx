// QR codes, bannières de l'accueil, membres, journal, mon compte.
import React, { useEffect, useState } from 'react';
import { view, espace, auth, fmtDate, fmtDay } from '../lib/api.js';
import { useEspace } from './Espace.jsx';
import { Field, Alert, MfaSetup } from './Auth.jsx';
import { Qr } from '../components/Qr.jsx';

const SITE = 'https://annexe.emanprod.com';
function useLoad(fn, deps = []) {
  const [state, set] = useState({ data: null, error: '' });
  const load = () => fn().then((data) => set({ data, error: '' })).catch((e) => set((s) => ({ data: s.data, error: e.message })));
  useEffect(() => { load(); }, deps);
  return [state.data, state.error, load];
}
/** Action d'un bouton : erreur affichée, confirmation 2FA si besoin. */
function useAction() {
  const { run } = useEspace();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (fn) => {
    setBusy(true); setError('');
    try { return await run(fn); } catch (e) { if (!e.cancelled) setError(e.message); return null; } finally { setBusy(false); }
  };
  return { act, error, busy, setError };
}
function CopyLink({ link, hours }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="linkBox">
      <p className="small">Lien valable {hours} h, à usage unique. Transmettez-le <strong>uniquement</strong> à la personne concernée (WhatsApp, SMS).</p>
      <input readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Lien" />
      <button type="button" className="btn line" onClick={() => navigator.clipboard?.writeText(link).then(() => setCopied(true))}>{copied ? 'Copié' : 'Copier le lien'}</button>
    </div>
  );
}

// ------------------------------------------------------------------------------- QR codes
export function QrCodes() {
  const [data, error, load] = useLoad(() => view('qr'));
  const [label, setLabel] = useState('');
  const [print, setPrint] = useState(null);
  const { act, error: err, busy } = useAction();
  if (print) {
    const url = `${SITE}/d/${print.code}`;
    return (
      <div className="printQr">
        <div className="noPrint actions"><button type="button" className="btn red" onClick={() => window.print()}>Imprimer</button><button type="button" className="btn line" onClick={() => setPrint(null)}>Retour</button></div>
        <div className="qrSheet">
          <img src="/logo-eman-prod.png" alt="E-MAN PROD" height="48" />
          <h1>Envoyez vos fichiers</h1>
          <p>Scannez ce code avec l’appareil photo de votre téléphone.</p>
          <Qr text={url} size={300} label={`QR code ${print.code}`} />
          <p className="small">{url.replace('https://', '')}</p>
          <p className="small muted">{print.label} · {print.code}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="stackLg">
      <header className="espaceHead"><h1>QR codes</h1><p className="muted">Chaque QR code imprimé (comptoir, vitrine…) mène au dépôt de fichiers. Les commandes gardent le QR code d’origine.</p></header>
      <form className="panel row" onSubmit={async (e) => { e.preventDefault(); if (await act(() => espace('qr.create', { label }))) { setLabel(''); load(); } }}>
        <Field label="Nom du nouveau QR code" placeholder="ex. Comptoir principal" required value={label} onChange={(e) => setLabel(e.target.value)} />
        <button className="btn red" disabled={busy}>Créer</button>
      </form>
      <Alert error={error || err} />
      {data && (data.codes.length ? (
        <table className="list">
          <thead><tr><th>Code</th><th>Nom</th><th>Dépôts</th><th>Créé</th><th>État</th><th /></tr></thead>
          <tbody>{data.codes.map((c) => (
            <tr key={c.id}><td><code>{c.code}</code></td><td>{c.label}</td><td>{c.deposits_count}</td><td>{fmtDay(c.created_at)}</td>
              <td>{c.active ? 'Actif' : `Désactivé le ${fmtDay(c.deactivated_at)}`}</td>
              <td className="actions">{c.active && <><button type="button" className="link" onClick={() => setPrint(c)}>Imprimer</button>
                <button type="button" className="link danger" onClick={async () => { if (window.confirm(`Désactiver « ${c.label} » ? Il ne permettra plus de déposer des fichiers.`) && await act(() => espace('qr.deactivate', { id: c.id }))) load(); }}>Désactiver</button></>}</td></tr>
          ))}</tbody>
        </table>
      ) : <p className="panel muted">Aucun QR code. Créez-en un pour le comptoir.</p>)}
    </div>
  );
}

// --------------------------------------------------------------------------------- Bannières
function BannerForm({ banner, images, links, onSaved, onCancel }) {
  const [f, setF] = useState(banner || { image: images[0], alt: '', tag: '', title: '', text: '', cta: '', href: '/services', active: true });
  const { act, error, busy } = useAction();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const save = async (e) => {
    e.preventDefault();
    const body = { id: f.id, image: f.image, alt: f.alt, tag: f.tag || '', title: f.title, text: f.text || '', cta: f.cta || '', href: f.cta ? f.href : null, active: f.active };
    if (await act(() => espace('banner.save', body))) onSaved();
  };
  return (
    <form className="panel stack" onSubmit={save}>
      <h2>{f.id ? 'Modifier la bannière' : 'Nouvelle bannière'}</h2>
      <fieldset className="imgPick"><legend>Image</legend>
        {images.map((src) => <label key={src} className={f.image === src ? 'on' : ''}><input type="radio" name="image" value={src} checked={f.image === src} onChange={set('image')} /><img src={src} alt="" /></label>)}
      </fieldset>
      <Field label="Description de l’image (lue par les lecteurs d’écran)" required value={f.alt} onChange={set('alt')} />
      <div className="grid2"><Field label="Petit titre (facultatif)" maxLength={40} value={f.tag || ''} onChange={set('tag')} /><Field label="Titre" maxLength={90} required value={f.title} onChange={set('title')} /></div>
      <label className="field"><span>Texte (facultatif)</span><textarea rows={2} maxLength={220} value={f.text || ''} onChange={set('text')} /></label>
      <div className="grid2">
        <Field label="Texte du bouton (facultatif)" maxLength={30} value={f.cta || ''} onChange={set('cta')} />
        <label className="field"><span>Le bouton mène à</span><select value={f.href || '/services'} onChange={set('href')} disabled={!f.cta}>{links.map((l) => <option key={l} value={l}>{{ '/': 'Accueil', '/depot': 'Déposer des fichiers', '/services': 'Services', '/qr-code': 'Dépôt par QR code', '/nous-trouver': 'Nous trouver' }[l]}</option>)}</select></label>
      </div>
      <label className="check"><input type="checkbox" checked={f.active} onChange={set('active')} /> Affichée sur l’accueil</label>
      <Alert error={error} />
      <div className="actions"><button className="btn red" disabled={busy}>Enregistrer</button><button type="button" className="btn line" onClick={onCancel}>Annuler</button></div>
    </form>
  );
}
export function Banners() {
  const [data, error, load] = useLoad(() => view('banners'));
  const [edit, setEdit] = useState(null);
  const { act, error: err } = useAction();
  if (edit) return <BannerForm banner={edit === 'new' ? null : edit} images={data.images} links={data.links} onCancel={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />;
  return (
    <div className="stackLg">
      <header className="espaceHead row"><div><h1>Bannières de l’accueil</h1><p className="muted">Elles défilent en haut de la page d’accueil, dans cet ordre. Une modification est visible en ligne en une minute environ.</p></div>
        <button type="button" className="btn red" onClick={() => setEdit('new')}>Nouvelle bannière</button></header>
      <Alert error={error || err} />
      {data && <ul className="bannerList">{data.banners.map((b, i) => (
        <li key={b.id} className={b.active ? '' : 'off'}>
          <img src={b.image} alt="" />
          <div><strong>{b.title}</strong><span className="small muted">{b.active ? 'Affichée' : 'Masquée'}{b.updated_by_label ? ` · modifiée par ${b.updated_by_label}` : ''}</span></div>
          <div className="actions">
            <button type="button" className="link" disabled={i === 0} onClick={async () => { await act(() => espace('banner.move', { id: b.id, dir: 'up' })); load(); }} aria-label={`Monter « ${b.title} »`}>↑</button>
            <button type="button" className="link" disabled={i === data.banners.length - 1} onClick={async () => { await act(() => espace('banner.move', { id: b.id, dir: 'down' })); load(); }} aria-label={`Descendre « ${b.title} »`}>↓</button>
            <button type="button" className="link" onClick={() => setEdit(b)}>Modifier</button>
            <button type="button" className="link danger" onClick={async () => { if (window.confirm(`Supprimer la bannière « ${b.title} » ?`) && await act(() => espace('banner.delete', { id: b.id }))) load(); }}>Supprimer</button>
          </div>
        </li>
      ))}{!data.banners.length && <li className="muted">Aucune bannière : l’accueil s’affiche sans bandeau.</li>}</ul>}
    </div>
  );
}

// ---------------------------------------------------------------------------------- Membres
function Invite({ roles, onDone }) {
  const [f, setF] = useState({ full_name: '', email: '', phone: '', role: 'agent' });
  const [link, setLink] = useState(null);
  const { act, error, busy } = useAction();
  if (link) return <div className="panel stack"><h2>Invitation créée</h2><CopyLink link={link.link} hours={link.expires_hours} /><button type="button" className="btn red" onClick={onDone}>Terminé</button></div>;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="panel stack" onSubmit={async (e) => { e.preventDefault(); const r = await act(() => espace('member.invite', f)); if (r) setLink(r); }}>
      <h2>Inviter un membre</h2>
      <div className="grid2"><Field label="Nom complet" required value={f.full_name} onChange={set('full_name')} /><Field label="Adresse e-mail" type="email" required value={f.email} onChange={set('email')} /></div>
      <div className="grid2"><Field label="Téléphone (facultatif)" value={f.phone} onChange={set('phone')} />
        <label className="field"><span>Rôle</span><select value={f.role} onChange={set('role')}>{roles.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}</select></label></div>
      <p className="small muted">{roles.find((r) => r.key === f.role)?.description}</p>
      <Alert error={error} />
      <div className="actions"><button className="btn red" disabled={busy}>Créer l’invitation</button><button type="button" className="btn line" onClick={onDone}>Annuler</button></div>
    </form>
  );
}
export function Members() {
  const [data, error, load] = useLoad(() => Promise.all([view('members'), view('roles')]).then(([m, r]) => ({ ...m, ...r })));
  const [inviting, setInviting] = useState(false);
  const [link, setLink] = useState(null);
  const { act, error: err } = useAction();
  if (inviting && data) return <Invite roles={data.roles} onDone={() => { setInviting(false); load(); }} />;
  const STATUS = { actif: 'Actif', invite: 'Invitation en attente', desactive: 'Désactivé' };
  return (
    <div className="stackLg">
      <header className="espaceHead row"><div><h1>Membres</h1><p className="muted">Aucune inscription publique : chaque compte part d’une invitation. Les actions sur les membres demandent un code Google Authenticator.</p></div>
        <button type="button" className="btn red" onClick={() => setInviting(true)}>Inviter un membre</button></header>
      <Alert error={error || err} />
      {link && <div className="panel stack"><h2>Lien pour {link.name}</h2><CopyLink link={link.link} hours={link.expires_hours} /><button type="button" className="link" onClick={() => setLink(null)}>Fermer</button></div>}
      {data && (
        <table className="list">
          <thead><tr><th>Membre</th><th>Rôle</th><th>État</th><th>2FA</th><th>Dernière connexion</th><th /></tr></thead>
          <tbody>{data.members.map((m) => (
            <tr key={m.id}>
              <td><strong>{m.full_name}</strong><br /><span className="small muted">{m.email}{m.created_by_kind === 'siege' ? ' · créé par le siège' : ''}</span></td>
              <td>{m.id === data.me ? m.role_name : (
                <select aria-label={`Rôle de ${m.full_name}`} value={m.role_key} onChange={async (e) => { await act(() => espace('member.role', { id: m.id, role: e.target.value })); load(); }}>
                  {data.roles.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
                </select>)}</td>
              <td>{STATUS[m.status]}{m.locked ? ' · bloqué (essais)' : ''}</td>
              <td>{m.mfa ? 'Activée' : '—'}</td>
              <td className="small">{fmtDate(m.last_login_at)}</td>
              <td className="actions">{m.id !== data.me && <>
                {m.status === 'invite' && <button type="button" className="link" onClick={async () => { const r = await act(() => espace('member.invitation_link', { id: m.id })); if (r) setLink({ ...r, name: m.full_name }); }}>Nouveau lien d’invitation</button>}
                {m.status === 'actif' && <button type="button" className="link" onClick={async () => { const r = await act(() => espace('member.reset_link', { id: m.id })); if (r) setLink({ ...r, name: m.full_name }); }}>Nouveau mot de passe</button>}
                {m.status === 'actif' && <button type="button" className="link danger" onClick={async () => { if (window.confirm(`Désactiver ${m.full_name} ? Ses sessions seront fermées.`)) { await act(() => espace('member.status', { id: m.id, status: 'desactive' })); load(); } }}>Désactiver</button>}
                {m.status === 'desactive' && <button type="button" className="link" onClick={async () => { await act(() => espace('member.status', { id: m.id, status: 'actif' })); load(); }}>Réactiver</button>}
              </>}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------- Journal
const ACTIONS = {
  'auth.login': 'Connexion', 'auth.logout': 'Déconnexion', 'auth.mfa': 'Code 2FA', 'auth.mfa_enabled': '2FA activée', 'auth.mfa_disabled': '2FA désactivée', 'auth.step_up': 'Confirmation 2FA',
  'member.invited': 'Membre invité', 'member.activated': 'Compte activé', 'member.role_changed': 'Rôle modifié', 'member.disabled': 'Membre désactivé', 'member.reactivated': 'Membre réactivé',
  'member.reset_link_created': 'Lien de mot de passe créé', 'member.password_reset': 'Nouveau mot de passe', 'member.password_changed': 'Mot de passe changé', 'member.invitation_renewed': 'Invitation renouvelée',
  'order.created': 'Commande créée', 'order.status_changed': 'Statut de commande', 'order.first_opened': 'Commande ouverte',
  'qr.created': 'QR code créé', 'qr.deactivated': 'QR code désactivé', 'banner.created': 'Bannière créée', 'banner.updated': 'Bannière modifiée', 'banner.deleted': 'Bannière supprimée', 'banner.moved': 'Bannière déplacée',
  'siege.refused': 'Appel du siège refusé',
};
export function Journal() {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [more, setMore] = useState(true);
  const loadMore = (before) => view('audit', { before }).then((r) => { setRows((x) => [...x, ...r.entries]); setMore(r.entries.length === 100); }).catch((e) => setError(e.message));
  useEffect(() => { loadMore(); }, []);
  return (
    <div className="stackLg">
      <header className="espaceHead"><h1>Journal</h1><p className="muted">Toutes les actions de l’annexe et du siège. Ce journal ne peut être ni modifié ni effacé.</p></header>
      <Alert error={error} />
      <table className="list">
        <thead><tr><th>Date</th><th>Qui</th><th>Action</th><th>Sur</th><th>Résultat</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.id} className={r.result !== 'ok' ? 'refused' : ''}>
            <td className="small">{fmtDate(r.at)}</td>
            <td>{r.actor_label || r.actor_kind}{r.actor_kind === 'siege' && <span className="pill">siège</span>}</td>
            <td>{ACTIONS[r.action] || r.action}{r.data?.to ? ` → ${r.data.to}` : ''}</td>
            <td className="small">{r.entity_type === 'order' ? <a href={`/espace/commande/${r.entity_id}`}>{r.entity_id}</a> : r.entity_type || '—'}</td>
            <td>{{ ok: 'OK', refuse: 'Refusé', echec: 'Échec' }[r.result]}</td>
          </tr>
        ))}</tbody>
      </table>
      {more && rows.length > 0 && <button type="button" className="btn line" onClick={() => loadMore(rows[rows.length - 1].id)}>Plus ancien</button>}
    </div>
  );
}

// ------------------------------------------------------------------------------- Mon compte
export function Account() {
  const { me } = useEspace();
  const [pw, setPw] = useState({ current: '', password: '', confirm: '' });
  const [ok, setOk] = useState('');
  const [mfa, setMfa] = useState(false);
  const [code, setCode] = useState('');
  const { act, error, busy, setError } = useAction();
  return (
    <div className="stackLg">
      <header className="espaceHead"><h1>Mon compte</h1><p className="muted">{me.full_name} · {me.email} · {me.role.name}</p></header>
      <form className="panel stack narrow" onSubmit={async (e) => {
        e.preventDefault(); setOk('');
        if (pw.password !== pw.confirm) return setError('Les deux nouveaux mots de passe ne sont pas identiques.');
        if (await act(() => auth('password_change', { current: pw.current, password: pw.password }))) { setOk('Mot de passe changé. Vos autres sessions ont été fermées.'); setPw({ current: '', password: '', confirm: '' }); }
      }}>
        <h2>Mot de passe</h2>
        <Field label="Mot de passe actuel" type="password" autoComplete="current-password" required value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
        <Field label="Nouveau mot de passe" type="password" autoComplete="new-password" minLength={12} required value={pw.password} onChange={(e) => setPw({ ...pw, password: e.target.value })} hint="12 caractères au moins." />
        <Field label="Confirmez" type="password" autoComplete="new-password" required value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
        <Alert error={error} ok={ok} />
        <button className="btn red" disabled={busy}>Changer le mot de passe</button>
      </form>
      <section className="panel stack narrow">
        <h2>Google Authenticator</h2>
        {me.mfa_enabled ? (
          <>
            <p>Activé. Un code est demandé à chaque connexion et pour les actions sensibles.</p>
            {!me.role.mfa_required && (
              <form className="row" onSubmit={async (e) => { e.preventDefault(); if (await act(() => auth('mfa_disable', { code }))) window.location.reload(); }}>
                <Field label="Code pour désactiver" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} />
                <button className="btn line" disabled={busy}>Désactiver</button>
              </form>
            )}
          </>
        ) : mfa ? (
          <MfaSetup start={() => auth('mfa_start')} confirm={(c) => auth('mfa_confirm', { code: c })} onDone={() => window.location.reload()} />
        ) : (
          <><p className="muted">Recommandé : protège votre compte même si votre mot de passe est découvert.</p><button type="button" className="btn red" onClick={() => setMfa(true)}>Activer</button></>
        )}
      </section>
    </div>
  );
}

// Connexion des membres, invitation (premier mot de passe) et nouveau mot de passe.
import React, { useEffect, useState } from 'react';
import { auth, api } from '../lib/api.js';
import { Qr } from '../components/Qr.jsx';

function Shell({ title, lead, children }) {
  return (
    <section className="authPage">
      <div className="authCard">
        <h1>{title}</h1>
        {lead && <p className="lead small">{lead}</p>}
        {children}
      </div>
    </section>
  );
}
export function Field({ label, hint, ...props }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input {...props} />
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function Alert({ error, ok }) {
  if (error) return <p className="alert bad" role="alert">{error}</p>;
  if (ok) return <p className="alert good" role="status">{ok}</p>;
  return null;
}

/** Codes de secours : affichés une seule fois. */
export function RecoveryCodes({ codes, onDone, doneLabel = 'J’ai noté mes codes, continuer' }) {
  return (
    <div className="stack">
      <p>Gardez ces <strong>codes de secours</strong> en lieu sûr (papier, coffre). Chacun permet une connexion si vous perdez votre téléphone. Ils ne seront plus jamais affichés.</p>
      <ul className="codes">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
      <button type="button" className="btn red" onClick={onDone}>{doneLabel}</button>
    </div>
  );
}

/** Activation de Google Authenticator (QR code + code de vérification). */
export function MfaSetup({ start, confirm, onDone }) {
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [codes, setCodes] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { start().then(setSetup).catch((e) => setError(e.message)); }, []);
  if (codes) return <RecoveryCodes codes={codes} onDone={onDone} />;
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { const r = await confirm(code); setCodes(r.recovery_codes); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="stack">
      <ol className="steps">
        <li>Installez <strong>Google Authenticator</strong> sur votre téléphone.</li>
        <li>Dans l’application, touchez « + » puis « Scanner un QR code ».</li>
        <li>Saisissez ci-dessous le code à 6 chiffres affiché.</li>
      </ol>
      {setup && (
        <div className="mfaQr">
          <Qr text={setup.uri} size={190} label="QR code à scanner avec Google Authenticator" />
          <p className="small">Pas de caméra ? Clé à saisir : <code className="secret">{setup.secret.match(/.{1,4}/g).join(' ')}</code></p>
        </div>
      )}
      <Field label="Code à 6 chiffres" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required value={code} onChange={(e) => setCode(e.target.value)} />
      <Alert error={error} />
      <button className="btn red" disabled={busy || !setup}>{busy ? 'Vérification…' : 'Activer'}</button>
    </form>
  );
}

export function Connexion() {
  const [step, setStep] = useState('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const after = () => { window.location.replace('/espace'); };
  useEffect(() => { api('/api/v1/auth').then((r) => { if (r.member) after(); }).catch(() => {}); }, []);
  const run = async (fn) => {
    setBusy(true); setError('');
    try { await fn(); } catch (err) { setError(err.message); if (err.status === 401 && /expirée/.test(err.message)) setStep('password'); } finally { setBusy(false); }
  };
  if (step === 'enrolement') {
    return (
      <Shell title="Activez Google Authenticator" lead="Votre rôle protège des données sensibles : un code de votre téléphone sera demandé à chaque connexion.">
        <MfaSetup start={() => auth('enrol_start')} confirm={(c) => auth('enrol_confirm', { code: c })} onDone={after} />
      </Shell>
    );
  }
  if (step === 'code') {
    return (
      <Shell title="Code de vérification" lead={recovery ? 'Saisissez un de vos codes de secours (il ne servira qu’une fois).' : 'Ouvrez Google Authenticator et saisissez le code à 6 chiffres d’E-MAN PROD Annexe.'}>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => { await auth(recovery ? 'recovery' : 'code', { code }); after(); }); }}>
          <Field label={recovery ? 'Code de secours' : 'Code à 6 chiffres'} inputMode={recovery ? 'text' : 'numeric'} autoComplete="one-time-code" autoFocus required value={code} onChange={(e) => setCode(e.target.value)} />
          <Alert error={error} />
          <button className="btn red" disabled={busy}>{busy ? 'Vérification…' : 'Valider'}</button>
          <button type="button" className="link" onClick={() => { setRecovery(!recovery); setCode(''); setError(''); }}>{recovery ? 'Utiliser Google Authenticator' : 'Téléphone perdu ? Utiliser un code de secours'}</button>
        </form>
      </Shell>
    );
  }
  return (
    <Shell title="Espace des membres" lead="Réservé à l’équipe de l’annexe. Les comptes sont créés sur invitation d’un administrateur.">
      <form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => { const r = await auth('login', { email, password }); if (r.next === 'espace') after(); else setStep(r.next); }); }}>
        <Field label="Adresse e-mail" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field label="Mot de passe" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        <Alert error={error} />
        <button className="btn red" disabled={busy}>{busy ? 'Connexion…' : 'Se connecter'}</button>
        <p className="small muted">Mot de passe oublié ? Demandez un lien de nouveau mot de passe à un administrateur de l’annexe.</p>
      </form>
    </Shell>
  );
}

/** Invitation (premier mot de passe) ou nouveau mot de passe : même écran. */
export function SetPassword({ token, kind }) {
  const invite = kind === 'invitation';
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api(`/api/v1/auth?${invite ? 'invitation' : 'reset'}=${encodeURIComponent(token)}`).then(setInfo).catch((e) => setError(e.message));
  }, [token]);
  if (done) {
    return (
      <Shell title={invite ? 'Compte activé' : 'Mot de passe enregistré'} lead="Vous pouvez maintenant vous connecter.">
        <a className="btn red" href="/connexion">Se connecter</a>
      </Shell>
    );
  }
  const submit = async (e) => {
    e.preventDefault();
    if (p1 !== p2) return setError('Les deux mots de passe ne sont pas identiques.');
    setBusy(true); setError('');
    try { await auth(invite ? 'invitation_accept' : 'reset_accept', { token, password: p1 }); setDone(true); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <Shell title={invite ? 'Bienvenue dans l’équipe' : 'Nouveau mot de passe'} lead={info ? `${info.full_name} — ${info.email}` : null}>
      {!info && !error && <p className="muted">Vérification du lien…</p>}
      {!info && error && <><Alert error={error} /><a href="/connexion">Aller à la connexion</a></>}
      {info && (
        <form className="stack" onSubmit={submit}>
          <input type="email" autoComplete="username" value={info.email} readOnly hidden />
          <Field label="Choisissez un mot de passe" type="password" autoComplete="new-password" minLength={12} required value={p1} onChange={(e) => setP1(e.target.value)} hint="12 caractères au moins. Une phrase courte que vous retenez facilement est idéale." />
          <Field label="Confirmez le mot de passe" type="password" autoComplete="new-password" required value={p2} onChange={(e) => setP2(e.target.value)} />
          <Alert error={error} />
          <button className="btn red" disabled={busy}>{busy ? 'Enregistrement…' : invite ? 'Activer mon compte' : 'Enregistrer'}</button>
        </form>
      )}
    </Shell>
  );
}

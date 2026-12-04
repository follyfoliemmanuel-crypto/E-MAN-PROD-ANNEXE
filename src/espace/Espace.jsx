// Espace des membres : cadre (menu selon les permissions), confirmation 2FA des actions sensibles.
import React, { createContext, useContext, useEffect, useState } from 'react';
import { api, auth } from '../lib/api.js';
import { Field, Alert } from './Auth.jsx';
import { Dashboard, Orders, OrderDetail } from './Orders.jsx';
import { Banners as BannersAdmin, Members, Journal, Account } from './Admin.jsx';
import { DepotAdmin } from './DepotAdmin.jsx';
import { ConfirmProvider, useNotice } from './ui.jsx';

const Ctx = createContext(null);
export const useEspace = () => useContext(Ctx);

const MENU = [
  ['/espace', 'Tableau de bord', null],
  ['/espace/commandes', 'Commandes', 'orders.read'],
  ['/espace/commandes-qr', 'Commandes QR', 'orders.read'],
  ['/espace/depot', 'Dépôt par QR code', 'qr.manage'],
  ['/espace/bannieres', 'Bannières de l’accueil', 'content.manage'],
  ['/espace/membres', 'Membres', 'members.manage'],
  ['/espace/journal', 'Journal', 'audit.read'],
  ['/espace/compte', 'Mon compte', null],
];

function StepUp({ onDone, onCancel, message }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await auth('step_up', { code }); onDone(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="modalBack" role="dialog" aria-modal="true" aria-labelledby="stepup-t">
      <form className="modal stack" onSubmit={submit}>
        <h2 id="stepup-t">Confirmation</h2>
        <p className="muted">{message}</p>
        <Field label="Code Google Authenticator" inputMode="numeric" autoComplete="one-time-code" autoFocus required value={code} onChange={(e) => setCode(e.target.value)} />
        <Alert error={error} />
        <div className="actions"><button className="btn red" disabled={busy}>Confirmer</button><button type="button" className="btn line" onClick={onCancel}>Annuler</button></div>
      </form>
    </div>
  );
}

export function Espace({ path }) {
  const [me, setMe] = useState(undefined);
  const [step, setStep] = useState(null);
  const [notify, notice] = useNotice();
  useEffect(() => {
    api('/api/v1/auth').then((r) => { if (!r.member) window.location.replace('/connexion'); else setMe(r.member); })
      .catch(() => setMe(null));
  }, []);
  if (me === undefined) return <div className="espaceLoading">Chargement…</div>;
  if (!me) return <div className="espaceLoading"><Alert error="Connexion impossible pour le moment." /> <a href="/connexion">Réessayer</a></div>;

  const can = (p) => !p || me.permissions.includes(p);
  /** Lance une action ; si elle exige un code 2FA récent, le demande puis la relance. */
  const run = async (fn) => {
    try { return await fn(); } catch (err) {
      if (err.code === 'mfa_step_up') {
        return new Promise((resolve, reject) => setStep({
          message: err.message,
          done: async () => { setStep(null); try { resolve(await fn()); } catch (e) { reject(e); } },
          cancel: () => { setStep(null); reject(Object.assign(new Error('Action annulée.'), { cancelled: true })); },
        }));
      }
      throw err;
    }
  };
  const logout = async () => { await auth('logout').catch(() => {}); window.location.replace('/connexion'); };

  const p = path.replace(/\/+$/, '');
  const ref = p.match(/^\/espace\/commande\/(AX-[0-9]{4}-[0-9]{5,})$/);
  let page; let section = p;
  if (ref) { page = <OrderDetail reference={ref[1]} />; section = ''; }
  else if (p === '/espace') page = <Dashboard />;
  else if (p === '/espace/commandes' && can('orders.read')) page = <Orders kind="classique" />;
  else if (p === '/espace/commandes-qr' && can('orders.read')) page = <Orders kind="qr" />;
  else if (p === '/espace/depot' && can('qr.manage')) page = <div className="stackLg"><header className="espaceHead"><h1>Dépôt par QR code</h1><p className="muted">Le lien et le QR code mènent au formulaire public de dépôt de l’annexe.</p></header><div className="sg"><DepotAdmin notify={notify} /></div></div>;
  else if (p === '/espace/bannieres' && can('content.manage')) page = <BannersAdmin />;
  else if (p === '/espace/membres' && can('members.manage')) page = <Members />;
  else if (p === '/espace/journal' && can('audit.read')) page = <Journal />;
  else if (p === '/espace/compte') page = <Account />;
  else page = <div className="panel"><h1>Page introuvable</h1><p className="muted">Cette page n’existe pas ou votre rôle n’y donne pas accès.</p><a href="/espace">Tableau de bord</a></div>;

  return (
    <Ctx.Provider value={{ me, can, run, notify }}>
      <ConfirmProvider>
      <div className="espace">
        <aside className="espaceNav">
          <a href="/" className="brand"><img src="/logo-eman-prod.png" alt="E-MAN PROD" height="30" /><span>Annexe</span></a>
          <nav aria-label="Espace des membres">
            {MENU.filter(([, , perm]) => can(perm)).map(([href, label]) => <a key={href} href={href} aria-current={section === href ? 'page' : undefined}>{label}</a>)}
          </nav>
          <div className="who">
            <strong>{me.full_name}</strong>
            <span>{me.role.name}</span>
            <button type="button" className="link" onClick={logout}>Se déconnecter</button>
          </div>
        </aside>
        <main id="contenu" className="espaceMain">{page}</main>
      </div>
      {step && <StepUp message={step.message} onDone={step.done} onCancel={step.cancel} />}
      {notice}
      </ConfirmProvider>
    </Ctx.Provider>
  );
}

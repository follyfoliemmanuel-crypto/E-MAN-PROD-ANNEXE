// Fenêtre de confirmation (reprise du siège) : <dialog> natif, accessible au clavier.
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

const ConfirmContext = createContext(null);

export function ConfirmProvider({ children }) {
  const [ask, setAsk] = useState(null);
  const ref = useRef(null);
  const confirm = useCallback((opts) => new Promise((resolve) => setAsk({ ...opts, resolve })), []);
  useEffect(() => {
    if (ask && ref.current && !ref.current.open) ref.current.showModal();
  }, [ask]);
  const close = (answer) => {
    ref.current?.close();
    ask?.resolve(answer);
    setAsk(null);
  };
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {ask && (
        <dialog ref={ref} className="confirmDialog sg" aria-labelledby="confirm-title" onCancel={(e) => { e.preventDefault(); close(false); }}>
          <h2 id="confirm-title">{ask.title}</h2>
          {ask.text && <p>{ask.text}</p>}
          <div className="confirmActions">
            <button type="button" className="btn btnGhost btnSmall" onClick={() => close(false)} autoFocus>Annuler</button>
            <button type="button" className={`btn btnSmall ${ask.danger ? 'btnDanger' : 'btnPrimary'}`} onClick={() => close(true)}>{ask.confirm || 'Confirmer'}</button>
          </div>
        </dialog>
      )}
    </ConfirmContext.Provider>
  );
}

/** const confirm = useConfirm(); if (await confirm({ title, text, confirm, danger })) … */
export const useConfirm = () => useContext(ConfirmContext) || (async () => true);

/** Message bref en bas d'écran (enregistré, erreur…). */
export function useNotice() {
  const [n, setN] = useState(null);
  useEffect(() => { if (!n) return undefined; const t = setTimeout(() => setN(null), 5000); return () => clearTimeout(t); }, [n]);
  const notify = useCallback((text, tone = 'ok') => setN({ text, tone, k: Date.now() }), []);
  const el = n ? <p key={n.k} className={`notice ${n.tone}`} role={n.tone === 'error' ? 'alert' : 'status'}>{n.text}</p> : null;
  return [notify, el];
}

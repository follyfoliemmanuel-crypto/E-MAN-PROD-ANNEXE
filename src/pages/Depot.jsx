// Dépôt public de fichiers de l'annexe : /depot (QR code de l'annexe ou lien saisi à la main).
// Aucun compte, aucun champ obligatoire. Parcours principal : choisir ses fichiers → envoyer.
// Les fichiers partent vers le stockage dès qu'ils sont choisis (avec progression) ; la
// commande n'est créée qu'à l'envoi, après vérification de chaque fichier par le serveur.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Upload, FileText, FileImage, X, CheckCircle2, RotateCcw, SlidersHorizontal, Send, ChevronLeft, MessageCircle } from 'lucide-react';
import { depotApi, formatMb } from '../lib/depotApi.js';
import { DEPOT_ACCEPT, DEPOT_FORMATS_LABEL } from '../content/depot.js';
import { ANNEXE } from '../content/annexe.js';

const LOADED_AT = typeof performance !== 'undefined' ? performance.now() : 0;
const EXT = /\.([a-z0-9]{2,5})$/i;
const ALLOWED_EXT = DEPOT_ACCEPT.split(',').map((x) => x.slice(1));
const isImage = (name) => /\.(jpe?g|png|webp)$/i.test(name);
const uid = () => Math.random().toString(36).slice(2);
const sizeText = (b) => (b >= 1048576 ? formatMb(b) : `${Math.max(1, Math.round(b / 1024))} Ko`);

export function Depot() {
  const [config, setConfig] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [mode, setMode] = useState('rapide');
  const [items, setItems] = useState([]); // { key, file, name, size, status: queued|sending|ready|error, progress, id, error }
  const [message, setMessage] = useState('');
  const [category, setCategory] = useState('');
  const [options, setOptions] = useState({});
  const [contact, setContact] = useState({ name: '', phone: '' });
  const [showContact, setShowContact] = useState(false);
  const [review, setReview] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(null);
  const honeypot = useRef(null);
  const tokenRef = useRef(null);
  const tokenPromise = useRef(null);
  const inputRef = useRef(null);
  const reviewRef = useRef(null);
  const itemsRef = useRef([]);
  itemsRef.current = items;

  useEffect(() => {
    depotApi.config().then(setConfig).catch((e) => setLoadError(e.message));
  }, []);
  useEffect(() => { if (review) reviewRef.current?.focus(); }, [review]);

  const update = (key, patch) => setItems((list) => list.map((it) => (it.key === key ? { ...it, ...patch } : it)));
  const cat = config?.categories.find((c) => c.id === category);

  async function session() {
    if (tokenRef.current) return tokenRef.current;
    tokenPromise.current ||= depotApi.start(Math.round(performance.now() - LOADED_AT), honeypot.current?.value || '')
      .then((r) => { tokenRef.current = r.token; return r.token; })
      .finally(() => { tokenPromise.current = null; });
    return tokenPromise.current;
  }

  async function sendOne(it) {
    update(it.key, { status: 'sending', progress: 0, error: '' });
    try {
      const token = await session();
      const id = await depotApi.send(token, it.file, (p) => update(it.key, { progress: p }));
      update(it.key, { status: 'ready', progress: 1, id });
    } catch (e) {
      if (e.status === 401) tokenRef.current = null; // session expirée : une nouvelle sera ouverte
      update(it.key, { status: 'error', error: e.message });
    }
  }

  function addFiles(list) {
    setError('');
    const max = config.max_file_mb * 1048576;
    const room = config.max_files - items.length;
    const chosen = [...list];
    if (chosen.length > room) setError(`${config.max_files} fichiers au maximum par envoi : ${chosen.length - Math.max(0, room)} fichier(s) non ajouté(s).`);
    const fresh = chosen.slice(0, Math.max(0, room)).map((file) => {
      const ext = (file.name.match(EXT)?.[1] || '').toLowerCase();
      const problem = !ALLOWED_EXT.includes(ext) ? `Format non accepté (.${ext || '?'}). Formats acceptés : ${DEPOT_FORMATS_LABEL}.`
        : file.size > max ? `Fichier trop volumineux (${formatMb(file.size)}) : ${config.max_file_mb} Mo maximum.`
          : file.size === 0 ? 'Fichier vide.' : '';
      return { key: uid(), file, name: file.name, size: file.size, status: problem ? 'error' : 'queued', progress: 0, error: problem, fixed: Boolean(problem) };
    });
    setItems((x) => [...x, ...fresh]);
    // Envois en série (connexion mobile) : un fichier après l'autre, la liste reste utilisable.
    (async () => { for (const it of fresh) if (it.status === 'queued') await sendOne(it); })();
  }

  async function remove(it) {
    setItems((x) => x.filter((y) => y.key !== it.key));
    if (it.id && tokenRef.current) depotApi.remove(tokenRef.current, it.id).catch(() => {});
  }

  const ready = items.filter((i) => i.status === 'ready');
  const busyUpload = items.some((i) => i.status === 'sending' || i.status === 'queued');
  const failed = items.filter((i) => i.status === 'error');
  const filledOptions = useMemo(() => (cat ? cat.fields.filter((f) => String(options[f.id] ?? '').trim()).map((f) => [f.label, `${options[f.id]}${f.unit ? ` ${f.unit}` : ''}`]) : []), [cat, options]);
  const missingRequired = mode === 'detaille' && cat ? cat.fields.filter((f) => f.required && !String(options[f.id] ?? '').trim()).map((f) => f.label) : [];

  function askReview(e) {
    e.preventDefault();
    setError('');
    if (!items.length) return setError('Ajoutez au moins un fichier.');
    if (failed.length) return setError('Un fichier n’a pas pu être envoyé : réessayez-le ou retirez-le de la liste.');
    if (missingRequired.length) return setError(`À renseigner : ${missingRequired.join(', ')}.`);
    setReview(true);
  }

  async function submit() {
    setSending(true);
    setError('');
    try {
      // Attend la fin des envois en cours avant de créer la commande.
      for (let i = 0; i < 1200 && itemsRef.current.some((x) => x.status === 'sending' || x.status === 'queued'); i += 1) await new Promise((r) => setTimeout(r, 250));
      const now = itemsRef.current;
      if (now.some((x) => x.status === 'error')) throw new Error('Un fichier n’a pas pu être envoyé : réessayez-le ou retirez-le de la liste.');
      const r = await depotApi.submit({
        token: tokenRef.current,
        file_ids: now.filter((i) => i.status === 'ready').map((i) => i.id),
        mode,
        category: mode === 'detaille' ? category || null : null,
        options: mode === 'detaille' && cat ? Object.fromEntries(Object.entries(options).filter(([k, v]) => cat.fields.some((f) => f.id === k) && String(v).trim())) : {},
        message: message.trim(),
        name: contact.name.trim(),
        phone: contact.phone.trim(),
      });
      setDone(r);
      window.scrollTo({ top: 0 });
    } catch (e) {
      // Rien n'est perdu : la liste, le message et les options restent en place.
      setError(e.message);
      setReview(false);
    } finally {
      setSending(false);
    }
  }

  function restart() {
    tokenRef.current = null;
    setItems([]); setMessage(''); setOptions({}); setCategory(''); setContact({ name: '', phone: '' });
    setDone(null); setReview(false); setMode('rapide'); setError('');
  }

  return (
    <div className="depot">
      <header className="depotBar">
        <img src="/logo-eman-prod.png" width="132" height="45" alt="E-MAN PROD" />
        <span>Dépôt de fichiers · Annexe d’Agbavi</span>
      </header>
      <main id="contenu" className="depotMain">
        {loadError && <p className="formError" role="alert">{loadError}</p>}
        {!config && !loadError && <p className="muted" aria-busy="true">Chargement…</p>}
        {config && !config.enabled && (
          <section className="depotCard">
            <h1 className="depotTitle">Dépôt momentanément fermé</h1>
            <p>Présentez-vous à l’annexe d’Agbavi ou envoyez vos fichiers sur WhatsApp.</p>
            <a className="btn btnPrimary" href={ANNEXE.whatsappLink}><MessageCircle size={18} aria-hidden="true" /> WhatsApp</a>
          </section>
        )}
        {config?.enabled && done && (
          <section className="depotCard depotDone" aria-live="polite">
            <CheckCircle2 size={56} aria-hidden="true" className="depotDoneIcon" />
            <h1 className="depotTitle">Fichiers bien reçus</h1>
            <p>Votre référence :</p>
            <p className="depotRef">{done.reference}</p>
            <p>{done.files} fichier{done.files > 1 ? 's' : ''} transmis. L’équipe de l’annexe s’en occupe : donnez cette référence au comptoir.</p>
            <button type="button" className="btn btnGhost" onClick={restart}>Faire un autre envoi</button>
          </section>
        )}
        {config?.enabled && !done && (
          <form className="depotCard" onSubmit={askReview} noValidate>
            <h1 className="depotTitle">Envoyez vos fichiers</h1>
            {mode === 'rapide'
              ? <p className="depotLead">Vous êtes pressé ? Envoyez simplement vos fichiers et expliquez-nous ce que vous souhaitez. Notre secrétaire vous accompagnera pour les détails.</p>
              : <p className="depotLead">Précisez ce que vous voulez si vous le savez déjà. Tout est facultatif : laissez vide ce que vous ne savez pas.</p>}

            {/* Piège à robots : invisible pour les personnes. */}
            <div className="depotTrap" aria-hidden="true">
              <label>Site web <input ref={honeypot} name="website" tabIndex={-1} autoComplete="off" /></label>
            </div>

            <div className={`depotDrop${items.length ? ' hasFiles' : ''}`}
              onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add('over'); }}
              onDragLeave={(e) => e.currentTarget.classList.remove('over')}
              onDrop={(e) => { e.preventDefault(); e.currentTarget.classList.remove('over'); if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files); }}>
              <button type="button" className="btn btnPrimary depotPick" onClick={() => inputRef.current?.click()} disabled={items.length >= config.max_files}>
                <Upload size={20} aria-hidden="true" /> {items.length ? 'Ajouter des fichiers' : 'Choisir mes fichiers'}
              </button>
              <input ref={inputRef} type="file" multiple accept={DEPOT_ACCEPT} className="sr" tabIndex={-1} aria-hidden="true"
                onChange={(e) => { if (e.target.files?.length) addFiles(e.target.files); e.target.value = ''; }} />
              <p className="hint">{DEPOT_FORMATS_LABEL} · {config.max_file_mb} Mo par fichier · {config.max_files} fichiers au plus</p>
            </div>

            {items.length > 0 && (
              <ul className="depotFiles" aria-label="Fichiers choisis">
                {items.map((it) => (
                  <li key={it.key} className={`depotFile ${it.status}`} data-uploading={it.status === 'sending' || it.status === 'queued' ? '1' : undefined}>
                    {isImage(it.name) ? <FileImage size={20} aria-hidden="true" /> : <FileText size={20} aria-hidden="true" />}
                    <span className="depotFileName">
                      <strong>{it.name}</strong>
                      <small>{sizeText(it.size)}{it.status === 'ready' && ' · reçu'}{it.status === 'sending' && ` · envoi ${Math.round(it.progress * 100)} %`}{it.status === 'queued' && ' · en attente'}</small>
                      {it.status === 'sending' && <span className="depotProgress" role="progressbar" aria-label={`Envoi de ${it.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(it.progress * 100)}><span style={{ width: `${Math.round(it.progress * 100)}%` }} /></span>}
                      {it.status === 'error' && <small className="depotFileError" role="alert">{it.error}</small>}
                    </span>
                    {it.status === 'error' && !it.fixed && <button type="button" className="iconBtn" onClick={() => sendOne(it)} aria-label={`Réessayer l’envoi de ${it.name}`}><RotateCcw size={18} aria-hidden="true" /></button>}
                    <button type="button" className="iconBtn" onClick={() => remove(it)} aria-label={`Retirer ${it.name}`}><X size={18} aria-hidden="true" /></button>
                  </li>
                ))}
              </ul>
            )}

            <div className="depotModes" role="radiogroup" aria-label="Type d’envoi">
              <button type="button" role="radio" aria-checked={mode === 'rapide'} className={`depotMode${mode === 'rapide' ? ' on' : ''}`} onClick={() => setMode('rapide')}>
                <Send size={18} aria-hidden="true" /><span><strong>Envoi rapide</strong><small>Mes fichiers et, si je veux, un message</small></span>
              </button>
              <button type="button" role="radio" aria-checked={mode === 'detaille'} className={`depotMode${mode === 'detaille' ? ' on' : ''}`} onClick={() => setMode('detaille')}>
                <SlidersHorizontal size={18} aria-hidden="true" /><span><strong>Personnaliser ma commande</strong><small>Format, quantité, papier… (facultatif)</small></span>
              </button>
            </div>

            {mode === 'detaille' && (
              <fieldset className="depotDetail">
                <legend className="fieldLabel">Votre besoin</legend>
                <div className="depotCats">
                  {config.categories.map((c) => (
                    <button type="button" key={c.id} className={`chip${category === c.id ? ' on' : ''}`} aria-pressed={category === c.id} onClick={() => { setCategory(category === c.id ? '' : c.id); setOptions({}); }}>{c.name}</button>
                  ))}
                </div>
                {cat && cat.fields.length > 0 && (
                  <div className="depotFields">
                    {cat.fields.map((f) => (
                      <label key={f.id} className="field">
                        <span className="fieldLabel">{f.label}{f.unit ? ` (${f.unit})` : ''}{f.required ? ' *' : ''}</span>
                        {f.type === 'select' ? (
                          <select value={options[f.id] || ''} onChange={(e) => setOptions((o) => ({ ...o, [f.id]: e.target.value }))}>
                            <option value="">— Je ne sais pas —</option>
                            {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
                          </select>
                        ) : (
                          <input type={f.type === 'number' ? 'number' : 'text'} inputMode={f.type === 'number' ? 'numeric' : undefined} min={f.type === 'number' ? 1 : undefined}
                            maxLength={200} value={options[f.id] || ''} onChange={(e) => setOptions((o) => ({ ...o, [f.id]: e.target.value }))} />
                        )}
                      </label>
                    ))}
                  </div>
                )}
              </fieldset>
            )}

            <label className="field">
              <span className="fieldLabel">{mode === 'detaille' ? 'Instructions supplémentaires' : 'Votre message'} <span className="muted">(facultatif)</span></span>
              <textarea rows={3} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)}
                placeholder="ex. Je voudrais 100 photocopies recto verso. Ou : je préfère expliquer à la secrétaire." />
            </label>

            {!showContact ? (
              <button type="button" className="linkBtn" onClick={() => setShowContact(true)}>Laisser mon nom ou mon numéro (facultatif)</button>
            ) : (
              <div className="depotContact">
                <label className="field"><span className="fieldLabel">Nom <span className="muted">(facultatif)</span></span>
                  <input autoComplete="name" maxLength={80} value={contact.name} onChange={(e) => setContact((c) => ({ ...c, name: e.target.value }))} /></label>
                <label className="field"><span className="fieldLabel">WhatsApp <span className="muted">(facultatif)</span></span>
                  <input type="tel" inputMode="tel" autoComplete="tel" maxLength={25} value={contact.phone} onChange={(e) => setContact((c) => ({ ...c, phone: e.target.value.replace(/[^+0-9 ().-]/g, '') }))} placeholder="+228 …" /></label>
              </div>
            )}

            {error && <p className="formError" role="alert">{error}</p>}
            <button className="btn btnPrimary depotSend" disabled={!items.length}>
              <Send size={20} aria-hidden="true" /> {mode === 'detaille' ? 'Envoyer ma commande' : 'Envoyer mes fichiers'}
            </button>
            <p className="hint depotPrivacy">Vos fichiers sont transmis uniquement à l’équipe de l’annexe E-MAN PROD et effacés quelques jours après la fin de votre commande.</p>
          </form>
        )}

        {review && !done && (
          <div className="depotSheet" role="dialog" aria-modal="true" aria-labelledby="depot-recap">
            <div className="depotSheetBody" tabIndex={-1} ref={reviewRef}>
              <h2 id="depot-recap" className="depotTitle">Vérifiez avant d’envoyer</h2>
              <dl className="depotRecap">
                <dt>Fichiers</dt>
                <dd><ul>{items.map((i) => <li key={i.key}>{i.name} <span className="muted">({sizeText(i.size)}{i.status !== 'ready' ? ', envoi en cours' : ''})</span></li>)}</ul></dd>
                <dt>Message</dt><dd>{message.trim() || <span className="muted">Aucun (vous expliquerez à la secrétaire)</span>}</dd>
                {mode === 'detaille' && <><dt>Catégorie</dt><dd>{cat?.name || <span className="muted">Non précisée</span>}</dd></>}
                {mode === 'detaille' && filledOptions.length > 0 && <><dt>Options</dt><dd><ul>{filledOptions.map(([l, v]) => <li key={l}>{l} : {v}</li>)}</ul></dd></>}
                {(contact.name.trim() || contact.phone.trim()) && <><dt>Contact</dt><dd>{[contact.name.trim(), contact.phone.trim()].filter(Boolean).join(' · ')}</dd></>}
              </dl>
              <div className="formActions">
                <button type="button" className="btn btnPrimary" onClick={submit} disabled={sending}>{sending ? (busyUpload ? 'Fin de l’envoi des fichiers…' : 'Envoi…') : 'Confirmer l’envoi'}</button>
                <button type="button" className="btn btnGhost" onClick={() => setReview(false)} disabled={sending}><ChevronLeft size={18} aria-hidden="true" /> Modifier</button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

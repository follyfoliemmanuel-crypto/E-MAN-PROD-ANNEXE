// Aperçu et impression des documents d'une commande, depuis l'espace de l'équipe.
// L'impression passe TOUJOURS par la fenêtre d'impression du navigateur (copies, format du
// papier, orientation, pages, couleur, mise à l'échelle) : rien n'est imprimé sans elle, et le
// site ne prétend jamais qu'une impression physique a eu lieu.
// Les originaux ne sont jamais modifiés : on lit une copie dans le navigateur.
import { view } from './api.js';

export const VIEW_MAX = 4 * 1024 * 1024;
export const isPdf = (f) => f.mime_type === 'application/pdf';
export const isImg = (f) => /^image\/(jpeg|png|webp)$/.test(f.mime_type);
export const printable = (f) => isPdf(f) || isImg(f);

/**
 * Octets du document (copie locale), lus par un lien temporaire (5 min) du bucket de l'annexe,
 * obtenu après contrôle du droit « fichiers ». null = lecture impossible ici.
 */
export async function fetchFileBlob(f) {
  if (!printable(f)) return null;
  try {
    const { url } = await view('file', { id: f.id, inline: '1' });
    const r = await fetch(url, { mode: 'cors', credentials: 'omit' });
    if (r.ok) return new Blob([await r.arrayBuffer()], { type: f.mime_type });
  } catch { /* lecture impossible : l'appelant propose le téléchargement */ }
  return null;
}

function printFrame(build) {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.className = 'printFrame';
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      setTimeout(() => {
        try { frame.contentWindow.focus(); frame.contentWindow.print(); resolve(); } catch (e) { reject(e); }
        setTimeout(() => frame.remove(), 120000);
      }, 400);
    };
    frame.onload = go;
    // Certains lecteurs PDF ne signalent pas la fin du chargement : on n'attend pas indéfiniment.
    setTimeout(go, 8000);
    build(frame);
    document.body.appendChild(frame);
  });
}

/** Image : centrée, entière, proportions respectées (jamais étirée ni rognée). */
function printImageUrl(url, name) {
  return printFrame((frame) => {
    frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><title>${String(name).replace(/[<&]/g, '')}</title></head>
<body style="margin:0;display:flex;align-items:center;justify-content:center;height:100vh">
<img src="${url}" alt="" style="max-width:100%;max-height:100vh;object-fit:contain;display:block"></body></html>`;
  });
}

function printPdfUrl(url) {
  return printFrame((frame) => { frame.src = url; });
}

/** Imprime un document (PDF ou image). Renvoie false si ce format ne s'imprime pas ici. */
export async function printFile(f) {
  const blob = await fetchFileBlob(f);
  if (!blob) return false;
  const url = URL.createObjectURL(blob);
  setTimeout(() => URL.revokeObjectURL(url), 180000);
  await (isPdf(f) ? printPdfUrl(url) : printImageUrl(url, f.original_name));
  return true;
}

/** Aperçu : adresse locale du document (PDF ou image), à afficher dans la page. */
export async function previewUrl(f) {
  const blob = await fetchFileBlob(f);
  return blob ? URL.createObjectURL(blob) : null;
}

async function imageToPng(blob) {
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  c.getContext('2d').drawImage(bmp, 0, 0);
  const out = await new Promise((ok) => c.toBlob(ok, 'image/png'));
  return new Uint8Array(await out.arrayBuffer());
}

/**
 * Impression groupée : PDF et images sélectionnés réunis TEMPORAIREMENT en un seul document
 * (dans le navigateur, rien n'est enregistré). Chaque PDF garde ses pages et leurs dimensions ;
 * chaque image a sa page A4 (portrait ou paysage selon l'image), entière et sans déformation.
 * Renvoie la liste des fichiers à traiter un par un (format non imprimable ou illisible ici).
 */
export async function printTogether(files, onStep = () => {}) {
  const { PDFDocument } = await import('pdf-lib');
  const out = await PDFDocument.create();
  const skipped = [];
  let added = 0;
  for (const [i, f] of files.entries()) {
    onStep(i, files.length, f);
    const blob = await fetchFileBlob(f);
    if (!blob) { skipped.push(f); continue; }
    try {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (isPdf(f)) {
        const src = await PDFDocument.load(bytes, { ignoreEncryption: false });
        const pages = await out.copyPages(src, src.getPageIndices());
        pages.forEach((p) => out.addPage(p));
      } else {
        const img = f.mime_type === 'image/jpeg' ? await out.embedJpg(bytes) : await out.embedPng(f.mime_type === 'image/png' ? bytes : await imageToPng(blob));
        const landscape = img.width > img.height;
        const [W, H] = landscape ? [841.89, 595.28] : [595.28, 841.89];
        const m = 28.35; // marge de 1 cm
        const s = Math.min((W - 2 * m) / img.width, (H - 2 * m) / img.height);
        const page = out.addPage([W, H]);
        page.drawImage(img, { x: (W - img.width * s) / 2, y: (H - img.height * s) / 2, width: img.width * s, height: img.height * s });
      }
      added += 1;
    } catch {
      skipped.push(f); // PDF protégé ou abîmé : à imprimer seul
    }
  }
  if (added) {
    const url = URL.createObjectURL(new Blob([await out.save()], { type: 'application/pdf' }));
    setTimeout(() => URL.revokeObjectURL(url), 180000);
    await printPdfUrl(url);
  }
  return { added, skipped };
}

// QR code du dépôt de fichiers et affiche imprimable (A4, A5, carré, personnalisé).
// Une seule mise en page (en millimètres) sert à l'affiche à l'écran (SVG), à l'impression
// et au PDF (vectoriel, pdf-lib chargé seulement quand on télécharge le PDF).
// Le QR code est généré dans le navigateur (aucun service extérieur) et pointe TOUJOURS vers
// l'adresse publique officielle (jamais localhost ni une adresse de test).
import { qrMatrix } from './qr.js';
import { PUBLIC_SITE, DEPOT_PATH } from '../content/depot.js';
import { ANNEXE } from '../content/annexe.js';

export const DEPOT_URL = `${PUBLIC_SITE}${DEPOT_PATH}`;
export const DEPOT_URL_TEXT = DEPOT_URL.replace(/^https:\/\//, '');
const NAVY = '#0f1b3d';
const BLUE = '#1e26c4';
const RED = '#d3121c';
const MUTED = '#56607a';
const QUIET = 4; // zone de silence : 4 modules blancs autour du code (norme)

export const FORMATS = {
  a4: { label: 'A4 (21 × 29,7 cm)', w: 210, h: 297 },
  a5: { label: 'A5 (14,8 × 21 cm)', w: 148, h: 210 },
  carre: { label: 'Carré (20 × 20 cm)', w: 200, h: 200 },
};
export function formatSize(format, w, h) {
  if (FORMATS[format]) return FORMATS[format];
  const cw = Math.round(Number(w));
  const ch = Math.round(Number(h));
  if (cw >= 80 && cw <= 1000 && ch >= 80 && ch <= 1000) return { label: `Personnalisé (${cw / 10} × ${ch / 10} cm)`, w: cw, h: ch };
  return FORMATS.a4;
}

/** Vérifie l'adresse encodée : https, domaine officiel, jamais une adresse locale. */
export function assertPublicUrl(url = DEPOT_URL) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(u.hostname) || u.hostname.endsWith('.vercel.app')) {
    throw new Error('Adresse du QR code invalide : elle doit être l’adresse publique du site.');
  }
  return url;
}

export function qrModules(url = DEPOT_URL) {
  return qrMatrix(assertPublicUrl(url));
}

/** QR code seul en SVG (fond blanc, zone de silence), contraste maximal. */
export function qrSvgString(url = DEPOT_URL, { size = 1024, color = NAVY } = {}) {
  const m = qrModules(url);
  const n = m.length + QUIET * 2;
  let d = '';
  m.forEach((row, y) => row.forEach((dark, x) => { if (dark) d += `M${x + QUIET} ${y + QUIET}h1v1h-1z`; }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="QR code : envoyer vos fichiers à E-MAN PROD (${DEPOT_URL_TEXT})"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="${color}"/></svg>`;
}

/** QR code seul en PNG (pour un graphiste, un document, les réseaux). */
export async function qrPngBlob(url = DEPOT_URL, { px = 1200, color = NAVY } = {}) {
  const m = qrModules(url);
  const n = m.length + QUIET * 2;
  const scale = Math.max(1, Math.floor(px / n));
  const c = document.createElement('canvas');
  c.width = c.height = n * scale;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = color;
  m.forEach((row, y) => row.forEach((dark, x) => { if (dark) ctx.fillRect((x + QUIET) * scale, (y + QUIET) * scale, scale, scale); }));
  return new Promise((ok, ko) => c.toBlob((b) => (b ? ok(b) : ko(new Error('Image du QR code impossible à créer.'))), 'image/png'));
}

function footerText() {
  const wa = ANNEXE.whatsapp;
  return `E-MAN PROD · Annexe d’Agbavi, Yésuvito${wa ? `   |   WhatsApp ${wa}` : ''}`;
}

/**
 * Mise en page de l'affiche, en millimètres. Le logo est AU-DESSUS du code, jamais posé sur
 * ses modules : le code reste lisible même abîmé (correction d'erreur M).
 */
export function posterLayout(w, h) {
  const u = Math.min(w, h / 1.414) / 100; // unité : tailles proportionnelles à une affiche A
  const margin = 6 * u;
  const els = [];
  let y = margin;
  const logoW = Math.min(46 * u, w - 2 * margin);
  const logoH = (logoW * 57) / 168;
  els.push({ t: 'logo', x: (w - logoW) / 2, y, w: logoW, h: logoH });
  y += logoH + 3 * u;
  els.push({ t: 'rect', x: (w - 18 * u) / 2, y, w: 18 * u, h: 1.1 * u, fill: RED, r: 0.5 * u });
  y += 1.1 * u + 8 * u;
  for (const line of ['PASSEZ VOTRE COMMANDE', 'FACILEMENT']) {
    els.push({ t: 'text', text: line, x: w / 2, y, size: 7.2 * u, bold: true, fill: NAVY, max: w - 2 * margin });
    y += 7.6 * u;
  }
  y += 0.6 * u;
  els.push({ t: 'text', text: 'Scannez pour envoyer vos fichiers.', x: w / 2, y, size: 4.2 * u, fill: MUTED, max: w - 2 * margin });
  y += 4 * u;
  const footerH = 9 * u;
  const bottom = h - footerH - 3 * u - 6.2 * u - 2.5 * u - 3.6 * u - 2 * u;
  const frame = 2.6 * u;
  const qr = Math.max(20, Math.min(w - 2 * margin - 2 * frame, bottom - y - 2 * frame));
  const qx = (w - qr) / 2;
  els.push({ t: 'rect', x: qx - frame, y, w: qr + 2 * frame, h: qr + 2 * frame, fill: NAVY, r: 3 * u });
  els.push({ t: 'qr', x: qx, y: y + frame, size: qr });
  y += qr + 2 * frame + 7.4 * u;
  els.push({ t: 'text', text: DEPOT_URL_TEXT, x: w / 2, y, size: 6.2 * u, bold: true, fill: BLUE, max: w - 2 * margin });
  y += 5.6 * u;
  els.push({ t: 'text', text: 'Pas de caméra ? Saisissez notre adresse web.', x: w / 2, y, size: 3.6 * u, fill: MUTED, max: w - 2 * margin });
  els.push({ t: 'rect', x: 0, y: h - footerH, w, h: footerH, fill: NAVY, r: 0 });
  els.push({ t: 'text', text: footerText(), x: w / 2, y: h - footerH / 2 + 1.2 * u, size: 2.9 * u, fill: '#ffffff', max: w - 2 * margin });
  return { w, h, els };
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Affiche en SVG (millimètres), pour l'écran et l'impression. */
export function posterSvg(w, h, { logoHref = '/logo-eman-prod.png' } = {}) {
  const { els } = posterLayout(w, h);
  const m = qrModules();
  const n = m.length + QUIET * 2;
  const parts = els.map((e) => {
    if (e.t === 'logo') return `<image href="${logoHref}" x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" preserveAspectRatio="xMidYMid meet"/>`;
    if (e.t === 'rect') return `<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" rx="${e.r}" fill="${e.fill}"/>`;
    if (e.t === 'qr') {
      const s = e.size / n;
      let d = '';
      m.forEach((row, yy) => row.forEach((dark, xx) => { if (dark) d += `M${xx + QUIET} ${yy + QUIET}h1v1h-1z`; }));
      return `<g transform="translate(${e.x} ${e.y}) scale(${s})" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="${NAVY}"/></g>`;
    }
    // Largeur estimée (Inter) : resserrée seulement si le texte risque de dépasser.
    const est = String(e.text).length * e.size * (e.bold ? 0.62 : 0.53);
    const fit = est > e.max ? ` textLength="${e.max}" lengthAdjust="spacingAndGlyphs"` : '';
    return `<text x="${e.x}" y="${e.y}" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="${e.size}" font-weight="${e.bold ? 800 : 500}" fill="${e.fill}"${fit}>${esc(e.text)}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}mm" height="${h}mm" role="img" aria-label="Affiche : passez votre commande facilement, scannez le QR code ou saisissez ${DEPOT_URL_TEXT}"><rect width="${w}" height="${h}" fill="#fff"/>${parts.join('')}</svg>`;
}

/** Affiche en PDF vectoriel, prête à imprimer (pdf-lib, chargé à la demande). */
export async function posterPdfBlob(w, h) {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pt = (mm) => (mm * 72) / 25.4;
  const hex = (c) => rgb(parseInt(c.slice(1, 3), 16) / 255, parseInt(c.slice(3, 5), 16) / 255, parseInt(c.slice(5, 7), 16) / 255);
  const doc = await PDFDocument.create();
  doc.setTitle('Affiche QR code — E-MAN PROD');
  doc.setAuthor('E-MAN PROD');
  doc.setSubject(`Dépôt de fichiers : ${DEPOT_URL}`);
  const page = doc.addPage([pt(w), pt(h)]);
  const H = pt(h);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const logoBytes = await fetch('/logo-eman-prod.png').then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
  const logo = logoBytes ? await doc.embedPng(logoBytes) : null;
  const m = qrModules();
  const n = m.length + QUIET * 2;
  for (const e of posterLayout(w, h).els) {
    if (e.t === 'logo' && logo) page.drawImage(logo, { x: pt(e.x), y: H - pt(e.y + e.h), width: pt(e.w), height: pt(e.h) });
    else if (e.t === 'rect') page.drawRectangle({ x: pt(e.x), y: H - pt(e.y + e.h), width: pt(e.w), height: pt(e.h), color: hex(e.fill) });
    else if (e.t === 'qr') {
      const s = pt(e.size) / n;
      const x0 = pt(e.x);
      const y0 = H - pt(e.y);
      page.drawRectangle({ x: x0, y: y0 - n * s, width: n * s, height: n * s, color: rgb(1, 1, 1) });
      // Modules contigus d'une ligne regroupés en un seul rectangle : fichier léger, rendu net.
      m.forEach((row, yy) => {
        for (let xx = 0; xx < row.length;) {
          if (!row[xx]) { xx += 1; continue; }
          let end = xx;
          while (end < row.length && row[end]) end += 1;
          page.drawRectangle({ x: x0 + (xx + QUIET) * s, y: y0 - (yy + QUIET + 1) * s, width: (end - xx) * s + 0.01, height: s + 0.01, color: hex(NAVY) });
          xx = end;
        }
      });
    } else if (e.t === 'text') {
      const font = e.bold ? bold : regular;
      let size = pt(e.size);
      while (size > 4 && font.widthOfTextAtSize(e.text, size) > pt(e.max)) size -= 0.25;
      const tw = font.widthOfTextAtSize(e.text, size);
      page.drawText(e.text, { x: pt(e.x) - tw / 2, y: H - pt(e.y), size, font, color: hex(e.fill) });
    }
  }
  return new Blob([await doc.save()], { type: 'application/pdf' });
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// QR code réel de la page de dépôt (toujours l'adresse de production, jamais localhost).
import React, { useMemo } from 'react';
import { qrMatrix } from '../lib/qr.js';
import { ANNEXE } from '../content/annexe.js';

export function DepotQr({ size = 220 }) {
  const { d, n } = useMemo(() => {
    const m = qrMatrix(ANNEXE.depotUrl);
    let path = '';
    m.forEach((row, y) => row.forEach((dark, x) => { if (dark) path += `M${x + 4} ${y + 4}h1v1h-1z`; }));
    return { d: path, n: m.length + 8 };
  }, []);
  return (
    <svg viewBox={`0 0 ${n} ${n}`} width={size} height={size} shapeRendering="crispEdges" role="img" aria-label={`QR code : ${ANNEXE.depotUrl.replace('https://', '')}`}>
      <rect width={n} height={n} fill="#fff" />
      <path d={d} fill="#0f1b3d" />
    </svg>
  );
}

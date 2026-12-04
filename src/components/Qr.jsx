// QR code dessiné dans la page (aucun service extérieur).
import React, { useMemo } from 'react';
import { qrMatrix } from '../lib/qr.js';

export function Qr({ text, size = 200, label }) {
  const { d, n } = useMemo(() => {
    const m = qrMatrix(text);
    let path = '';
    m.forEach((row, y) => row.forEach((dark, x) => { if (dark) path += `M${x + 4} ${y + 4}h1v1h-1z`; }));
    return { d: path, n: m.length + 8 };
  }, [text]);
  return (
    <svg viewBox={`0 0 ${n} ${n}`} width={size} height={size} shapeRendering="crispEdges" role="img" aria-label={label || 'QR code'}>
      <rect width={n} height={n} fill="#fff" />
      <path d={d} fill="#0f1b3d" />
    </svg>
  );
}

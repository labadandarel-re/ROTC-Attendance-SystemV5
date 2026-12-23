import { useMemo } from 'react';
import { makeQR } from '../qr.js';

// Draws a QR code as SVG and lets the user download it as a PNG image.
export default function QRCode({ value, size = 200, label, displayLabel }) {
  const modules = useMemo(() => makeQR(value), [value]);
  const n = modules.length;
  const quiet = 4;
  const total = n + quiet * 2;
  const path = [];
  modules.forEach((row, y) => row.forEach((dark, x) => { if (dark) path.push(`M${x + quiet} ${y + quiet}h1v1h-1z`); }));

  function download() {
    const scale = 10;
    const canvas = document.createElement('canvas');
    canvas.width = total * scale;
    canvas.height = total * scale;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000';
    modules.forEach((row, y) => row.forEach((dark, x) => { if (dark) ctx.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale); }));
    const link = document.createElement('a');
    link.download = `QR-${label || value}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  return (
    <div className="qr-box">
      <svg viewBox={`0 0 ${total} ${total}`} width={size} height={size} role="img" aria-label={`Attendance QR code for ${displayLabel || label || "cadet"}`} shapeRendering="crispEdges">
        <rect width={total} height={total} fill="#fff" />
        <path d={path.join('')} fill="#000" />
      </svg>
      <code>{displayLabel || `ADSSU-ROTC · ${label || "Cadet"}`}</code>
      <button type="button" className="btn btn-secondary" onClick={download}>Download QR as PNG</button>
    </div>
  );
}

import { useMemo } from 'react';
import { qrSvgPath } from '@/shared/qr/qrCode';

// `value` as a QR code: one SVG, black on white because phone cameras read
// that most reliably. Renders nothing if the value does not fit a code.
export default function QrCode({ value, label, className }) {
  const qr = useMemo(() => qrSvgPath(value), [value]);
  if (!qr) return null;
  return (
    <svg className={className} viewBox={`0 0 ${qr.size} ${qr.size}`} shapeRendering="crispEdges" role="img" aria-label={label}>
      <rect width={qr.size} height={qr.size} fill="#fff" />
      <path d={qr.path} fill="#000" />
    </svg>
  );
}

import { useMemo } from 'react';
import Svg, { Path, Rect } from 'react-native-svg';
import { qrSvgPath } from '@shared/qr/qrCode';

/**
 * `value` as a QR code, `size` points square. Black on white because phone
 * cameras read that most reliably. Renders nothing if the value does not fit
 * a code. Same encoder as web (components/ui/QrCode.js).
 */
export default function QrCode({ value, size, label }: { value: string; size: number; label?: string }) {
  const qr = useMemo(() => qrSvgPath(value), [value]);
  if (!qr) return null;
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${qr.size} ${qr.size}`} accessibilityLabel={label}>
      <Rect width={qr.size} height={qr.size} fill="#fff" />
      <Path d={qr.path} fill="#000" />
    </Svg>
  );
}

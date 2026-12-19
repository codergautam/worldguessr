/** The QR code for `text` as rows (true = dark module); null if the text is too long (over 134 bytes). */
export function qrMatrix(text: string): boolean[][] | null;

/**
 * The same code as one SVG path on a square of `size` units, with the light
 * margin scanners need; null if the text is too long. Draw it black on white.
 */
export function qrSvgPath(text: string): { size: number; path: string } | null;

/**
 * Cleans item/spec descriptions that were pasted from AI/LaTeX/markdown sources.
 *
 * Handles both intact LaTeX ("\text{G.711}", "\geq", "^{\circ}C") and the residue left after the
 * backslashes were stripped ("textG.711", "le 7textW", "^circtextC", "69.1 times 66.9"), and re-inserts the
 * line breaks that were lost between glued headings ("EnclosurePower Provisioning:").
 * Returns plain Unicode text; lines are separated by "\n". Idempotent.
 */

const SUP: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻', '+': '⁺' };
const SUB: Record<string, string> = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉' };
const mapChars = (s: string, table: Record<string, string>) => (/^[-+\d]+$/.test(s) ? [...s].map((c) => table[c] ?? c).join('') : null);

/** LaTeX commands (with backslash) -> Unicode. */
const COMMANDS: Record<string, string> = {
  geq: '≥', ge: '≥', leq: '≤', le: '≤', times: '×', pm: '±', mp: '∓', approx: '≈', neq: '≠', cdot: '·', circ: '°',
  degree: '°', mu: 'µ', Omega: 'Ω', omega: 'ω', alpha: 'α', beta: 'β', delta: 'Δ', Delta: 'Δ', pi: 'π', infty: '∞',
  rightarrow: '→', to: '→', leftarrow: '←', ldots: '…', dots: '…', quad: ' ', qquad: ' ',
};

// Units that follow a stripped "\text{" ("textm", "textkg"...). Anything else lowercase is left alone ("textile").
const TEXT_UNITS = 'm|mm|cm|km|kg|g|mg|s|ms|us|kHz|Hz|dB|fps|rpm|mp|mb|gb|tb|kb|min|hr';

export function cleanSpecText(input: unknown): string {
  if (input === null || input === undefined) return '';
  let s = String(input).replace(/\r\n?/g, '\n');

  // ---- intact LaTeX ----
  s = s.replace(/\$\$?([^$]+)\$\$?/g, '$1'); // $...$ math delimiters
  s = s.replace(/\\(?:text|textbf|textit|mathrm|mathbf|mathit|operatorname)\s*\{([^{}]*)\}/g, '$1');
  s = s.replace(/\^\s*\{?\s*\\(?:circ|degree)\s*\}?/g, '°'); // ^{\circ}
  s = s.replace(/\^\s*\{([^{}]*)\}/g, (m, g) => mapChars(g.trim(), SUP) ?? m);
  s = s.replace(/_\s*\{(\d+)\}/g, (_m, g) => mapChars(g, SUB) ?? g);
  s = s.replace(/\\([A-Za-z]+)/g, (m, name) => COMMANDS[name] ?? m);
  s = s.replace(/\\%/g, '%').replace(/\\&/g, '&').replace(/\\_/g, '_').replace(/\\[,;:! ]/g, ' ').replace(/\\\\/g, '\n');

  // ---- residue after the backslashes were stripped ----
  s = s.replace(/\^\s*\{?circ\}?/g, '°'); // ^circ / ^{circ}
  s = s.replace(/(?<=\d)text/g, ''); // 4text TB, 512text MB, 802.3textaf, 3.5text-Inch (a digit never precedes a real "text")
  s = s.replace(/(?<=[a-z])text(?=[A-Z0-9])/g, ' '); // SingletextRJ45 -> Single RJ45
  s = s.replace(/(?<![A-Za-z])text(?=[A-Z0-9(+\-°µ])/g, ''); // textG.711, textVDC, text(PoE
  s = s.replace(new RegExp(`(?<![A-Za-z])text(?=(?:${TEXT_UNITS})(?![A-Za-z]))`, 'g'), ''); // textm, textkg
  s = s.replace(/(?<=[\d)%])\s+times\s+(?=[\d(])/g, ' × '); // 69.1 times 66.9
  s = s.replace(/(?<=[\d)A-Za-z%°])\s+(?:geq?|ge)\s+(?=[\d(])/g, ' ≥ '); // "ge 7"
  s = s.replace(/(?<=[A-Za-z%°)])\s+(?:leq?|le)\s+(?=\d)/g, ' ≤ '); // "Max le 7" / "RH le 95%"
  s = s.replace(/(?<=[A-Za-z%°)])\s+pm\s*(?=\d)/g, ' ± '); // "VDC pm 25%"
  s = s.replace(/(?<=\d)\s*(?:circ)(?=\s*[CF]\b)/g, '°'); // 30 circ C

  // ---- glued headings / sentences ----
  s = s.replace(/([A-Za-z0-9)%])\.([A-Z][a-z])/g, '$1.\n$2'); // "monitoring.Audio Codecs:"
  s = s.replace(/([a-z])([A-Z][a-z])/g, '$1\n$2'); // "EnclosurePower" (PoE, PhilGEPS, iPhone are unaffected)
  s = s.replace(/(:)(?=[A-Z][a-z]+ )/g, '$1 ');

  // ---- tidy ----
  return s
    .split('\n')
    .map((l) => l.replace(/[ \t]{2,}/g, ' ').replace(/\s+([,;.)])/g, '$1').trim())
    .filter((l, i, a) => l !== '' || (i > 0 && a[i - 1] !== ''))
    .join('\n')
    .trim();
}

/** Spec text split into display lines (never empty). */
export const specLines = (input: unknown): string[] => {
  const t = cleanSpecText(input);
  return t ? t.split('\n').filter(Boolean) : [];
};

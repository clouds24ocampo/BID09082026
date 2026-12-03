import { describe, it, expect } from 'vitest';
import { cleanSpecText, specLines } from '../cleanSpecText';

describe('cleanSpecText', () => {
  it('removes stripped-LaTeX residue from the BOQ screenshot', () => {
    const out = cleanSpecText(
      'Audio Codecs: textG.711, textG.722.1,textG.726, textMP2L2, textPCM. Power Consumption: Max le 7textW (12textVDC) le 9textW (textPoE). ' +
      'Operating Range: -30^circtextC to+60^circtextC (-22^circtextF to +140^circtextF). Form Factor: approx 69.1 times 66.9 times 172.9textmm, weighing approx 330textg. 12textVDC pm 25%',
    );
    expect(out).not.toMatch(/text[A-Z0-9]|textm|textg|\^circ|\btimes\b/);
    expect(out).toContain('G.711');
    expect(out).toContain('≤ 7W');
    expect(out).toContain('-30°C');
    expect(out).toContain('69.1 × 66.9 × 172.9mm');
    expect(out).toContain('12VDC ± 25%');
  });

  it('removes "text" glued to numbers and words', () => {
    const out = cleanSpecText('(textPoE IEEE 802.3textaf,Class 3) Up to4text TB, 512text MB, 7,200text RPM, 6.0text Gbps, 3.5text-Inch, SingletextRJ45 port, context and textile');
    expect(out).toBe('(PoE IEEE 802.3af,Class 3) Up to4 TB, 512 MB, 7,200 RPM, 6.0 Gbps, 3.5-Inch, Single RJ45 port, context and textile');
  });

  it('converts intact LaTeX', () => {
    expect(cleanSpecText('$T \\geq 5\\,\\text{kg}$, 25^{\\circ}C, 10^{3} \\pm 2\\%, \\mu m')).toBe('T ≥ 5 kg, 25°C, 10³ ± 2%, µ m');
  });

  it('splits glued headings onto separate lines and leaves normal words alone', () => {
    const lines = specLines('Environmental EnclosurePower Provisioning: 12 VDC.Ingress Protection: IP67 PoE PhilGEPS textile');
    expect(lines).toEqual(['Environmental Enclosure', 'Power Provisioning: 12 VDC.', 'Ingress Protection: IP67 PoE PhilGEPS textile']);
  });

  it('is idempotent and null-safe', () => {
    const once = cleanSpecText('Optimizations\nStreaming: 12textVDC');
    expect(cleanSpecText(once)).toBe(once);
    expect(cleanSpecText(null)).toBe('');
  });
});

import { describe, expect, it } from 'vitest';
import { remainingSlack } from '../../../frontend/src/lib/slackAllocation.js';

describe('reparto exacto de metros de reserva', () => {
  it('calcula el resto sin errores de coma flotante', () => {
    expect(remainingSlack('20.1', '8.05')).toBe('12.05');
    expect(remainingSlack('0.3', '0.1')).toBe('0.2');
    expect(remainingSlack('20', '20')).toBe('0');
  });
  it('rechaza metros negativos, incompletos o mayores al total', () => {
    for (const value of ['', '-1', '21', '1e1', '.5']) expect(remainingSlack('20', value)).toBeNull();
  });
});

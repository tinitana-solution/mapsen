// Resta decimal exacta para mostrar el reparto sin errores de coma flotante.
export function remainingSlack(total: string, left: string): string | null {
  const decimal = /^(?:0|[1-9]\d*)(?:\.\d{1,30})?$/;
  if (!decimal.test(total) || !decimal.test(left)) return null;
  const [totalWhole, totalFraction = ''] = total.split('.');
  const [leftWhole, leftFraction = ''] = left.split('.');
  const precision = Math.max(totalFraction.length, leftFraction.length);
  const totalUnits = BigInt(totalWhole + totalFraction.padEnd(precision, '0'));
  const leftUnits = BigInt(leftWhole + leftFraction.padEnd(precision, '0'));
  if (leftUnits > totalUnits) return null;
  const digits = (totalUnits - leftUnits).toString().padStart(precision + 1, '0');
  if (!precision) return digits;
  const fraction = digits.slice(-precision).replace(/0+$/, '');
  return fraction ? `${digits.slice(0, -precision)}.${fraction}` : digits.slice(0, -precision);
}

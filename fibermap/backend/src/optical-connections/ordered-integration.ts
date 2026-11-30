import { BadRequestException } from '@nestjs/common';

// Distribuye todos los hilos de salida en orden, repartiendo primero los sobrantes.
export function orderedGroups<T>(inputs: T[], outputs: T[]) {
  if (!inputs.length || outputs.length < inputs.length || outputs.length > inputs.length * 16) {
    throw new BadRequestException('Se necesita al menos una salida y como máximo 16 salidas por hilo de entrada.');
  }
  const base = Math.floor(outputs.length / inputs.length);
  const extra = outputs.length % inputs.length;
  let start = 0;
  return inputs.map((input, index) => {
    const count = base + (index < extra ? 1 : 0);
    const group = { input, outputs: outputs.slice(start, start + count), ratio: count <= 8 ? '1:8' : '1:16' };
    start += count;
    return group;
  });
}

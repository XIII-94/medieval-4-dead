// WHY: Делегируем generateMap в новый L4D-генератор (Пакет L1), сохраняя публичную сигнатуру
import { generateMapL4D } from './mapGenL4D.js';

export { generateMapL4D };

export function generateMap(seed) {
  return generateMapL4D(seed);
}

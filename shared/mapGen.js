// WHY: Делегируем generateMap в L4D-генератор и экспортируем generateArenaMap для режима Арены
import { generateMapL4D, generateArenaMap } from './mapGenL4D.js';

export { generateMapL4D, generateArenaMap };

export function generateMap(seed) {
  return generateMapL4D(seed);
}

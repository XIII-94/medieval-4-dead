import { CONFIG } from './config.js';

export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

export function dist2D(ax, az, bx, bz) {
  return Math.hypot(ax - bx, az - bz);
}

export function dist3D(ax, ay, az, bx, by, bz) {
  return Math.hypot(ax - bx, ay - by, az - bz);
}

export function calcArmorMitigation(rawDamage, armor, armorPen = 0) {
  const effectiveArmor = clamp(armor - armorPen, 0, 0.85);
  return Math.max(1, Math.round(rawDamage * (1 - effectiveArmor)));
}

export function calcMeleeDamage(weaponId, classId, targetArmor = 0, isHeadshot = false) {
  const w = CONFIG.MELEE_WEAPONS[weaponId] || CONFIG.MELEE_WEAPONS.sword;
  const c = CONFIG.CLASSES[classId] || CONFIG.CLASSES.swordsman;
  const raw = w.damage * c.meleeDmgMult * (isHeadshot ? 1.4 : 1.0);
  const pen = (w.armorPen || 0) + (c.armorPenBonus || 0);
  return calcArmorMitigation(raw, targetArmor, pen);
}

export function calcRangedDamage(weaponId, classId, targetArmor = 0, isHeadshot = false) {
  const w = CONFIG.RANGED_WEAPONS[weaponId] || CONFIG.RANGED_WEAPONS.bow;
  const c = CONFIG.CLASSES[classId] || CONFIG.CLASSES.archer;
  const raw = w.damage * (isHeadshot ? 1.65 : 1.0);
  const pen = (w.armorPen || 0) + (c.armorPenBonus || 0);
  return calcArmorMitigation(raw, targetArmor, pen);
}

import type { Allergen, Ingredient, Station } from './types';

// Mirrors StationType in the Android app (app/src/main/java/.../model/Models.kt).
export const STATIONS: { id: Station; label: string }[] = [
  { id: 'grill', label: 'Grill' },
  { id: 'fryer', label: 'Fryer' },
  { id: 'pastry', label: 'Pastry' },
  { id: 'bar', label: 'Bar' },
];

export const STATION_LABEL: Record<Station, string> = {
  grill: 'Grill',
  fryer: 'Fryer',
  pastry: 'Pastry',
  bar: 'Bar',
};

/** Common allergens staff can tick when taking an order (same list and order as the database check). */
export const ALLERGENS: { id: Allergen; label: string }[] = [
  { id: 'peanuts', label: 'Peanuts' },
  { id: 'tree_nuts', label: 'Tree Nuts' },
  { id: 'seafood', label: 'Seafood' },
  { id: 'shellfish', label: 'Shellfish' },
  { id: 'dairy', label: 'Dairy' },
  { id: 'eggs', label: 'Eggs' },
  { id: 'soy', label: 'Soy' },
  { id: 'wheat', label: 'Wheat' },
  { id: 'gluten', label: 'Gluten' },
];

export const ALLERGEN_LABEL = Object.fromEntries(ALLERGENS.map((a) => [a.id, a.label])) as Record<
  Allergen,
  string
>;

/** Demonstration default, matching UNACKNOWLEDGED_TIMEOUT_SECONDS in the Android build. */
export const UNACKNOWLEDGED_TIMEOUT_SECONDS = 30;

/** Shown as "low" in the order screen when a dish has this many portions or fewer left. */
export const LOW_PORTIONS = 5;

const peso = new Intl.NumberFormat('en-PH', {
  style: 'currency',
  currency: 'PHP',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** ₱1,234.50 */
export function formatPeso(amount: number | string | null | undefined): string {
  return peso.format(Number(amount ?? 0));
}

const qty = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 3 });

/** 12.5 kg, 40 pcs */
export function formatStock(amount: number | string, unit: string): string {
  return `${qty.format(Number(amount))} ${unit}`;
}

export function isLowStock(ingredient: Pick<Ingredient, 'stock' | 'low_stock_level'>): boolean {
  return Number(ingredient.stock) <= Number(ingredient.low_stock_level);
}

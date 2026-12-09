import { supabase } from './supabase';
import type { Ingredient, MenuItem } from './types';
import { useLiveQuery } from './useLiveQuery';

const EMPTY_MENU: MenuItem[] = [];
const EMPTY_INGREDIENTS: Ingredient[] = [];

/** Menu with prices and live availability; stock changes update portions_left. */
export function useMenuCatalog() {
  const { data, error, loaded, reload } = useLiveQuery<MenuItem[]>(
    ['menu_items', 'ingredients'],
    () =>
      supabase
        .from('menu_catalog')
        .select('id, label, station, category, price, prep_minutes, is_available, sort_order, portions_left')
        .order('sort_order', { ascending: true }),
    EMPTY_MENU,
  );
  return { menu: data, menuError: error, menuLoaded: loaded, reloadMenu: reload };
}

export function useIngredients() {
  const { data, error, loaded, reload } = useLiveQuery<Ingredient[]>(
    ['ingredients'],
    () =>
      supabase
        .from('ingredients')
        .select('id, name, unit, stock, low_stock_level, updated_at')
        .order('name', { ascending: true }),
    EMPTY_INGREDIENTS,
  );
  return { ingredients: data, ingredientsError: error, ingredientsLoaded: loaded, reloadIngredients: reload };
}

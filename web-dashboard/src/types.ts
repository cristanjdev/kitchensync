export type OrderStatus = 'preparing' | 'ready' | 'acknowledged' | 'picked_up' | 'canceled';
export type ItemStatus = 'pending' | 'preparing' | 'ready';
export type Station = 'grill' | 'fryer' | 'pastry' | 'bar';
export type Role = 'controller' | 'kitchen' | 'waiter';
export type Allergen =
  | 'peanuts'
  | 'tree_nuts'
  | 'seafood'
  | 'shellfish'
  | 'dairy'
  | 'eggs'
  | 'soy'
  | 'wheat'
  | 'gluten';

export interface OrderItem {
  id: string;
  order_id: string;
  menu_item_id: string;
  menu_label: string;
  quantity: number;
  station: Station;
  status: ItemStatus;
  /** Price per unit when the order was placed (PostgREST returns numeric as number). */
  unit_price: number;
  created_at: string;
  preparing_at: string | null;
  ready_at: string | null;
}

export interface Order {
  id: string;
  order_number: number;
  restaurant_id: string;
  table_number: number;
  assigned_waiter_id: string | null;
  status: OrderStatus;
  total_amount: number;
  allergens: Allergen[];
  allergy_notes: string | null;
  created_at: string;
  preparing_at: string | null;
  estimated_ready_at: string | null;
  ready_at: string | null;
  acknowledged_at: string | null;
  picked_up_at: string | null;
  canceled_at: string | null;
  updated_at: string;
  order_items: OrderItem[];
}

export interface Profile {
  id: string;
  email: string;
  restaurant_id: string;
  role: Role;
  display_name: string;
}

export interface CreateOrderItem {
  menu_item_id: string;
  menu_label: string;
  quantity: number;
  station: Station;
}

/** A row of the menu_catalog view: menu item plus how many portions current stock allows. */
export interface MenuItem {
  id: string;
  label: string;
  station: Station;
  category: 'food' | 'beverage';
  price: number;
  prep_minutes: number;
  is_available: boolean;
  sort_order: number;
  /** null when the dish has no recipe (stock is not tracked). */
  portions_left: number | null;
}

export interface Ingredient {
  id: string;
  name: string;
  unit: string;
  stock: number;
  low_stock_level: number;
  updated_at: string;
}

export interface RecipeItem {
  menu_item_id: string;
  ingredient_id: string;
  quantity: number;
}

export interface InventoryMovement {
  id: string;
  ingredient_id: string;
  change: number;
  stock_after: number;
  reason: 'sale' | 'cancel_return' | 'restock' | 'count';
  order_id: string | null;
  note: string | null;
  created_at: string;
}

export type ReservationStatus = 'booked' | 'seated' | 'canceled' | 'no_show';

export interface Reservation {
  id: string;
  guest_name: string;
  table_number: number;
  reserved_for: string;
  party_size: number;
  notes: string | null;
  status: ReservationStatus;
  created_at: string;
}

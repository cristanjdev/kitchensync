-- KitchenSync 360 - Client Revisions (Dec 2026)
-- Apply AFTER 20261116000000_kitchensync360_schema.sql and upgrade-order-safety.sql. Safe to re-run.
--
--   1. Item prices          menu_items (price, prep time, availability); price snapshot on order_items
--   2. Reservations         reservations + save_reservation / set_reservation_status
--   3. Waiting-time tracker preparing_at timestamps + estimated_ready_at per order
--   4/6. Sales reports      sales_item_summary / sales_report (controller only)
--   5. Inventory            ingredients + recipe_items + inventory_movements; deducted on order creation
--   7. Kitchen statuses     set_station_status: Pending / Preparing / Ready to Serve per station
--   8. Allergy alerts       orders.allergens + orders.allergy_notes
--   +  Bar station          drinks are prepared and marked ready like food
--
-- Older app builds keep working: create_order keeps its 3-argument call shape (new arguments have
-- defaults) and accept_station_order / mark_item_ready are unchanged in behaviour.

begin;

-- ============================================================================
-- 1. MENU (prices, prep time, availability) + BAR STATION
-- ============================================================================

alter table public.order_items drop constraint if exists order_items_station_check;
alter table public.order_items
    add constraint order_items_station_check check (station in ('grill', 'fryer', 'pastry', 'bar'));

create table if not exists public.menu_items (
    id text primary key,
    restaurant_id text not null default 'rest_demo_001',
    label text not null,
    station text not null check (station in ('grill', 'fryer', 'pastry', 'bar')),
    category text not null default 'food' check (category in ('food', 'beverage')),
    price numeric(10, 2) not null check (price >= 0 and price <= 100000),
    prep_minutes integer not null default 10 check (prep_minutes between 1 and 180),
    is_available boolean not null default true,
    sort_order integer not null default 0,
    updated_at timestamptz not null default now()
);

insert into public.menu_items (id, label, station, category, price, prep_minutes, sort_order) values
    ('grill_chicken',      'Grilled Chicken',     'grill',  'food',     285, 18, 10),
    ('grill_salmon',       'Pan-Seared Salmon',   'grill',  'food',     495, 16, 20),
    ('grill_burger',       'Beef Burger',         'grill',  'food',     325, 14, 30),
    ('grill_pasta',        'Herb Charred Pasta',  'grill',  'food',     265, 12, 40),
    ('fryer_fries',        'French Fries',        'fryer',  'food',     125,  7, 50),
    ('fryer_onion_rings',  'Onion Rings',         'fryer',  'food',     145,  8, 60),
    ('fryer_croquettes',   'Potato Croquettes',   'fryer',  'food',     155,  9, 70),
    ('fryer_calamari',     'Crispy Calamari',     'fryer',  'food',     245, 10, 80),
    ('pastry_choco_cake',  'Chocolate Cake',      'pastry', 'food',     165,  5, 90),
    ('pastry_cheesecake',  'New York Cheesecake', 'pastry', 'food',     185,  5, 100),
    ('pastry_apple_tart',  'Warm Apple Tart',     'pastry', 'food',     155,  8, 110),
    ('bar_iced_tea',       'House Iced Tea',      'bar',    'beverage',  85,  3, 120),
    ('bar_lemonade',       'Fresh Lemonade',      'bar',    'beverage',  95,  4, 130),
    ('bar_coffee',         'Brewed Coffee',       'bar',    'beverage',  90,  4, 140),
    ('bar_mango_shake',    'Mango Shake',         'bar',    'beverage', 140,  5, 150),
    ('bar_soft_drink',     'Soft Drink',          'bar',    'beverage',  70,  1, 160),
    ('bar_water',          'Bottled Water',       'bar',    'beverage',  45,  1, 170)
on conflict (id) do nothing;

alter table public.order_items add column if not exists unit_price numeric(10, 2) not null default 0;
alter table public.order_items add column if not exists preparing_at timestamptz;

-- ============================================================================
-- 3 + 8. ORDER COLUMNS: totals, waiting-time tracker, allergy alert
-- ============================================================================

alter table public.orders add column if not exists total_amount numeric(10, 2) not null default 0;
alter table public.orders add column if not exists preparing_at timestamptz;
alter table public.orders add column if not exists estimated_ready_at timestamptz;
alter table public.orders add column if not exists allergens text[] not null default '{}';
alter table public.orders add column if not exists allergy_notes text;

alter table public.orders drop constraint if exists orders_allergens_check;
alter table public.orders add constraint orders_allergens_check check (
    allergens <@ array['peanuts', 'tree_nuts', 'seafood', 'shellfish', 'dairy', 'eggs', 'soy', 'wheat', 'gluten']::text[]
);
alter table public.orders drop constraint if exists orders_allergy_notes_check;
alter table public.orders add constraint orders_allergy_notes_check check (char_length(allergy_notes) <= 300);

create index if not exists idx_orders_restaurant_created on public.orders(restaurant_id, created_at);

-- Backfill orders placed before prices existed.
update public.order_items oi
set unit_price = m.price
from public.menu_items m
where m.id = oi.menu_item_id and oi.unit_price = 0;

update public.orders o
set total_amount = t.total
from (
    select order_id, sum(unit_price * quantity) as total
    from public.order_items group by order_id
) t
where t.order_id = o.id and o.total_amount = 0;

update public.orders o
set estimated_ready_at = o.created_at + make_interval(mins => t.mins)
from (
    select oi.order_id, max(m.prep_minutes) as mins
    from public.order_items oi join public.menu_items m on m.id = oi.menu_item_id
    group by oi.order_id
) t
where t.order_id = o.id and o.estimated_ready_at is null;

-- ============================================================================
-- 5. INVENTORY: ingredients, recipes, stock movements
-- ============================================================================

create table if not exists public.ingredients (
    id text primary key,
    restaurant_id text not null default 'rest_demo_001',
    name text not null,
    unit text not null,
    stock numeric(12, 3) not null default 0 check (stock >= 0),
    low_stock_level numeric(12, 3) not null default 0 check (low_stock_level >= 0),
    updated_at timestamptz not null default now()
);

create table if not exists public.recipe_items (
    menu_item_id text not null references public.menu_items(id) on delete cascade,
    ingredient_id text not null references public.ingredients(id) on delete cascade,
    quantity numeric(12, 3) not null check (quantity > 0),
    primary key (menu_item_id, ingredient_id)
);

create table if not exists public.inventory_movements (
    id uuid primary key default gen_random_uuid(),
    restaurant_id text not null default 'rest_demo_001',
    ingredient_id text not null references public.ingredients(id) on delete cascade,
    change numeric(12, 3) not null,
    stock_after numeric(12, 3) not null,
    reason text not null check (reason in ('sale', 'cancel_return', 'restock', 'count')),
    order_id uuid references public.orders(id) on delete set null,
    note text,
    created_by uuid references public.profiles(id),
    created_at timestamptz not null default now()
);

create index if not exists idx_inventory_movements_ingredient on public.inventory_movements(ingredient_id, created_at desc);

insert into public.ingredients (id, name, unit, stock, low_stock_level) values
    ('chicken_breast',  'Chicken Breast',         'pcs', 40,   10),
    ('salmon_fillet',   'Salmon Fillet',          'pcs',  5,    6),
    ('beef_patty',      'Beef Patty',             'pcs', 36,   10),
    ('burger_bun',      'Burger Bun',             'pcs', 36,   10),
    ('pasta',           'Pasta',                  'kg',   6,  1.5),
    ('butter',          'Butter',                 'kg',   3,  0.5),
    ('potatoes',        'Potatoes',               'kg',  25,    5),
    ('onions',          'Onions',                 'kg',   8,    2),
    ('squid',           'Squid',                  'kg',   4,    1),
    ('flour',           'Flour',                  'kg',  10,    2),
    ('cooking_oil',     'Cooking Oil',            'L',   18,    4),
    ('choco_cake',      'Chocolate Cake (Slice)', 'pcs', 16,    4),
    ('cheesecake',      'Cheesecake (Slice)',     'pcs',  3,    4),
    ('apples',          'Apples',                 'kg',   4,    1),
    ('tea_concentrate', 'Iced Tea Concentrate',   'L',    5,    1),
    ('lemons',          'Lemons',                 'pcs', 40,   12),
    ('coffee_beans',    'Coffee Beans',           'kg',   2,  0.4),
    ('milk',            'Milk',                   'L',    8,    2),
    ('mangoes',         'Mangoes',                'pcs', 24,    8),
    ('soft_drink_can',  'Soft Drink (Can)',       'pcs', 48,   12),
    ('bottled_water',   'Bottled Water',          'pcs', 48,   12)
on conflict (id) do nothing;

insert into public.recipe_items (menu_item_id, ingredient_id, quantity) values
    ('grill_chicken',     'chicken_breast',  1),
    ('grill_chicken',     'butter',          0.01),
    ('grill_salmon',      'salmon_fillet',   1),
    ('grill_salmon',      'butter',          0.02),
    ('grill_burger',      'beef_patty',      1),
    ('grill_burger',      'burger_bun',      1),
    ('grill_burger',      'onions',          0.03),
    ('grill_pasta',       'pasta',           0.12),
    ('grill_pasta',       'butter',          0.02),
    ('fryer_fries',       'potatoes',        0.25),
    ('fryer_fries',       'cooking_oil',     0.05),
    ('fryer_onion_rings', 'onions',          0.2),
    ('fryer_onion_rings', 'flour',           0.03),
    ('fryer_onion_rings', 'cooking_oil',     0.05),
    ('fryer_croquettes',  'potatoes',        0.2),
    ('fryer_croquettes',  'flour',           0.02),
    ('fryer_croquettes',  'cooking_oil',     0.05),
    ('fryer_calamari',    'squid',           0.15),
    ('fryer_calamari',    'flour',           0.03),
    ('fryer_calamari',    'cooking_oil',     0.05),
    ('pastry_choco_cake', 'choco_cake',      1),
    ('pastry_cheesecake', 'cheesecake',      1),
    ('pastry_apple_tart', 'apples',          0.15),
    ('pastry_apple_tart', 'flour',           0.08),
    ('pastry_apple_tart', 'butter',          0.03),
    ('bar_iced_tea',      'tea_concentrate', 0.25),
    ('bar_lemonade',      'lemons',          2),
    ('bar_coffee',        'coffee_beans',    0.018),
    ('bar_coffee',        'milk',            0.03),
    ('bar_mango_shake',   'mangoes',         2),
    ('bar_mango_shake',   'milk',            0.1),
    ('bar_soft_drink',    'soft_drink_can',  1),
    ('bar_water',         'bottled_water',   1)
on conflict (menu_item_id, ingredient_id) do nothing;

-- Menu with live availability: portions_left is how many more of the dish current stock allows
-- (null when the dish has no recipe). Runs with the caller's permissions, so RLS applies.
create or replace view public.menu_catalog with (security_invoker = true) as
select
    m.id, m.restaurant_id, m.label, m.station, m.category, m.price, m.prep_minutes,
    m.is_available, m.sort_order, m.updated_at,
    (
        select floor(min(i.stock / r.quantity))::integer
        from public.recipe_items r
        join public.ingredients i on i.id = r.ingredient_id
        where r.menu_item_id = m.id
    ) as portions_left
from public.menu_items m;

-- ============================================================================
-- 2. RESERVATIONS
-- ============================================================================

create table if not exists public.reservations (
    id uuid primary key default gen_random_uuid(),
    restaurant_id text not null default 'rest_demo_001',
    guest_name text not null check (char_length(btrim(guest_name)) between 1 and 80),
    table_number integer not null check (table_number between 1 and 999),
    reserved_for timestamptz not null,
    party_size integer not null check (party_size between 1 and 50),
    notes text check (char_length(notes) <= 300),
    status text not null default 'booked' check (status in ('booked', 'seated', 'canceled', 'no_show')),
    created_by uuid references public.profiles(id),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index if not exists idx_reservations_restaurant_time on public.reservations(restaurant_id, reserved_for);

-- ============================================================================
-- RLS for the new tables: staff read their restaurant's rows; all writes go through RPCs.
-- ============================================================================

alter table public.menu_items enable row level security;
alter table public.ingredients enable row level security;
alter table public.recipe_items enable row level security;
alter table public.inventory_movements enable row level security;
alter table public.reservations enable row level security;

drop policy if exists "Staff can view menu items" on public.menu_items;
create policy "Staff can view menu items" on public.menu_items
    for select to authenticated using (restaurant_id = public.current_user_restaurant_id());

drop policy if exists "Staff can view ingredients" on public.ingredients;
create policy "Staff can view ingredients" on public.ingredients
    for select to authenticated using (restaurant_id = public.current_user_restaurant_id());

drop policy if exists "Staff can view recipes" on public.recipe_items;
create policy "Staff can view recipes" on public.recipe_items
    for select to authenticated using (
        exists (
            select 1 from public.menu_items m
            where m.id = menu_item_id and m.restaurant_id = public.current_user_restaurant_id()
        )
    );

drop policy if exists "Controllers can view inventory movements" on public.inventory_movements;
create policy "Controllers can view inventory movements" on public.inventory_movements
    for select to authenticated using (
        restaurant_id = public.current_user_restaurant_id() and public.current_user_role() = 'controller'
    );

drop policy if exists "Staff can view reservations" on public.reservations;
create policy "Staff can view reservations" on public.reservations
    for select to authenticated using (restaurant_id = public.current_user_restaurant_id());

revoke all on public.menu_items, public.ingredients, public.recipe_items,
    public.inventory_movements, public.reservations, public.menu_catalog from anon, authenticated;
grant select on public.menu_items, public.ingredients, public.recipe_items,
    public.inventory_movements, public.reservations, public.menu_catalog to authenticated;

-- ============================================================================
-- Shared helper: the caller's profile, optionally requiring a role.
-- ============================================================================

create or replace function public.require_profile(p_role text default null)
returns public.profiles
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_profile public.profiles;
begin
    select * into v_profile from public.profiles where id = auth.uid();
    if not found then
        raise exception 'Unauthorized: profile not found for current user';
    end if;
    if p_role is not null and v_profile.role <> p_role then
        raise exception 'Forbidden: only the % role can do this (current role: %)', p_role, v_profile.role;
    end if;
    return v_profile;
end;
$$;

revoke all on function public.require_profile(text) from public, anon, authenticated;

-- ============================================================================
-- CREATE ORDER: server-side prices, allergies, wait estimate, stock deduction
-- ============================================================================

drop function if exists public.create_order(integer, jsonb, uuid);
drop function if exists public.create_order(integer, jsonb, uuid, text[], text);

create or replace function public.create_order(
    p_table_number integer,
    p_items jsonb,
    p_request_id uuid,
    p_allergens text[] default '{}',
    p_allergy_notes text default null
)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
    v_profile public.profiles;
    v_waiter_id uuid;
    v_order public.orders;
    v_item jsonb;
    v_menu public.menu_items;
    v_qty integer;
    v_item_count integer := 0;
    v_allergens text[];
    v_notes text;
    v_total numeric(10, 2);
    v_wait_minutes integer;
    v_use record;
    v_new_stock numeric(12, 3);
begin
    v_profile := public.require_profile('controller');

    if p_table_number is null or p_table_number <= 0 or p_table_number > 999 then
        raise exception 'Invalid table number: must be between 1 and 999';
    end if;
    if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
        raise exception 'Invalid order: must contain at least one menu item';
    end if;
    if p_request_id is null then
        raise exception 'A request identity is required';
    end if;

    -- Normalise allergies: known allergens only, de-duplicated, stable order; blank notes become null.
    select coalesce(array_agg(distinct a order by a), '{}')
    into v_allergens
    from unnest(coalesce(p_allergens, '{}')) as a
    where a is not null;
    if not (v_allergens <@ array['peanuts', 'tree_nuts', 'seafood', 'shellfish', 'dairy', 'eggs', 'soy', 'wheat', 'gluten']::text[]) then
        raise exception 'Unknown allergen in %', v_allergens;
    end if;
    v_notes := nullif(btrim(coalesce(p_allergy_notes, '')), '');
    if char_length(v_notes) > 300 then
        raise exception 'Allergy notes must be 300 characters or fewer';
    end if;

    -- Serialize retries of this request, including simultaneous HTTP calls.
    perform pg_advisory_xact_lock(hashtextextended(v_profile.id::text || p_request_id::text, 0));
    select * into v_order from public.orders
    where created_by = v_profile.id and request_id = p_request_id;
    if found then
        if v_order.table_number <> p_table_number or v_order.request_items <> p_items then
            raise exception 'Request identity was already used for a different order';
        end if;
        return v_order;
    end if;

    select id into v_waiter_id
    from public.profiles
    where restaurant_id = v_profile.restaurant_id and role = 'waiter'
    order by created_at asc
    limit 1;
    if v_waiter_id is null then
        raise exception 'Configure a waiter before creating orders';
    end if;

    insert into public.orders (
        request_id, created_by, request_items, restaurant_id, table_number, assigned_waiter_id,
        status, allergens, allergy_notes, created_at, updated_at
    ) values (
        p_request_id, v_profile.id, p_items, v_profile.restaurant_id, p_table_number, v_waiter_id,
        'preparing', v_allergens, v_notes, now(), now()
    )
    returning * into v_order;

    for v_item in select * from jsonb_array_elements(p_items)
    loop
        v_qty := coalesce((v_item->>'quantity')::integer, 0);
        if v_qty <= 0 or v_qty > 99 then
            raise exception 'Invalid item quantity: must be between 1 and 99';
        end if;

        -- Label, station and price always come from the menu, never from the client.
        select * into v_menu from public.menu_items
        where id = v_item->>'menu_item_id' and restaurant_id = v_profile.restaurant_id;
        if not found then
            raise exception 'Unknown menu item: %', coalesce(v_item->>'menu_item_id', '(missing)');
        end if;
        if not v_menu.is_available then
            raise exception '% is currently unavailable', v_menu.label;
        end if;

        insert into public.order_items (
            order_id, restaurant_id, menu_item_id, menu_label, quantity, station, unit_price,
            status, created_at, updated_at
        ) values (
            v_order.id, v_profile.restaurant_id, v_menu.id, v_menu.label, v_qty, v_menu.station, v_menu.price,
            'pending', now(), now()
        );
        v_item_count := v_item_count + 1;
    end loop;

    if v_item_count = 0 then
        raise exception 'Order must contain at least one valid item';
    end if;

    -- Deduct ingredients. Rows are locked in a fixed order so concurrent orders cannot deadlock
    -- or oversell; any shortage rolls back the whole order.
    for v_use in
        select i.id, i.name, i.unit, i.stock, u.used
        from (
            select r.ingredient_id, sum(r.quantity * oi.quantity) as used
            from public.order_items oi
            join public.recipe_items r on r.menu_item_id = oi.menu_item_id
            where oi.order_id = v_order.id
            group by r.ingredient_id
        ) u
        join public.ingredients i on i.id = u.ingredient_id
        order by i.id
        for update of i
    loop
        if v_use.stock < v_use.used then
            raise exception 'Out of stock: % (this order needs % %, only % left). Restock it in Inventory.',
                v_use.name, trim_scale(v_use.used), v_use.unit, trim_scale(v_use.stock);
        end if;
        update public.ingredients
        set stock = stock - v_use.used, updated_at = now()
        where id = v_use.id
        returning stock into v_new_stock;
        insert into public.inventory_movements (restaurant_id, ingredient_id, change, stock_after, reason, order_id, created_by)
        values (v_profile.restaurant_id, v_use.id, -v_use.used, v_new_stock, 'sale', v_order.id, v_profile.id);
    end loop;

    -- Estimated wait: the slowest station's longest dish, plus 2 minutes for every other open
    -- ticket already queued at that station (queue allowance capped at 15 minutes).
    select coalesce(max(s.prep + least(15, 2 * s.queued)), 10)
    into v_wait_minutes
    from (
        select oi.station, max(m.prep_minutes) as prep,
            (
                select count(distinct q.order_id)
                from public.order_items q
                join public.orders qo on qo.id = q.order_id
                where q.station = oi.station and q.status <> 'ready' and qo.status = 'preparing'
                  and qo.restaurant_id = v_profile.restaurant_id and qo.id <> v_order.id
            ) as queued
        from public.order_items oi
        join public.menu_items m on m.id = oi.menu_item_id
        where oi.order_id = v_order.id
        group by oi.station
    ) s;

    select coalesce(sum(unit_price * quantity), 0) into v_total
    from public.order_items where order_id = v_order.id;

    update public.orders
    set total_amount = v_total,
        estimated_ready_at = created_at + make_interval(mins => v_wait_minutes)
    where id = v_order.id
    returning * into v_order;

    return v_order;
end;
$$;

-- ============================================================================
-- 7. KITCHEN STATUS: Pending / Preparing / Ready to Serve for one station's part of an order
-- ============================================================================

-- Re-evaluates the order after station items change: records when preparation first started
-- and flips the order to 'ready' (which alerts the waiter) once every item is ready.
create or replace function public.refresh_order_progress(p_order_id uuid)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
    v_order public.orders;
    v_total integer;
    v_unready integer;
    v_started integer;
begin
    select count(*), count(*) filter (where status <> 'ready'), count(*) filter (where status <> 'pending')
    into v_total, v_unready, v_started
    from public.order_items where order_id = p_order_id;

    update public.orders
    set preparing_at = case when v_started = 0 then null else coalesce(preparing_at, now()) end,
        status = case when status = 'preparing' and v_total > 0 and v_unready = 0 then 'ready' else status end,
        ready_at = case when status = 'preparing' and v_total > 0 and v_unready = 0 then coalesce(ready_at, now()) else ready_at end,
        updated_at = now()
    where id = p_order_id
    returning * into v_order;
    return v_order;
end;
$$;

revoke all on function public.refresh_order_progress(uuid) from public, anon, authenticated;

create or replace function public.set_station_status(
    p_order_id uuid,
    p_station text,
    p_status text
)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
    v_profile public.profiles;
    v_order public.orders;
    v_count integer;
begin
    v_profile := public.require_profile('kitchen');

    if p_station not in ('grill', 'fryer', 'pastry', 'bar') then
        raise exception 'Invalid station: %', p_station;
    end if;
    if p_status not in ('pending', 'preparing', 'ready') then
        raise exception 'Invalid kitchen status: %', p_status;
    end if;

    select * into v_order from public.orders
    where id = p_order_id and restaurant_id = v_profile.restaurant_id
    for update;
    if not found then
        raise exception 'Order not found';
    end if;
    if v_order.status = 'canceled' then
        raise exception 'This order was canceled';
    end if;
    if v_order.status <> 'preparing' then
        -- The whole order is already ready to serve and the waiter has been alerted.
        if p_status = 'ready' then
            return v_order;
        end if;
        raise exception 'Order is already Ready to Serve and cannot be changed';
    end if;

    select count(*) into v_count from public.order_items
    where order_id = p_order_id and station = p_station;
    if v_count = 0 then
        raise exception 'This order has no % items', p_station;
    end if;

    update public.order_items
    set status = p_status,
        preparing_at = case when p_status = 'pending' then null else coalesce(preparing_at, now()) end,
        ready_at = case when p_status = 'ready' then coalesce(ready_at, now()) else null end,
        updated_at = now()
    where order_id = p_order_id and station = p_station and status <> p_status;

    return public.refresh_order_progress(p_order_id);
end;
$$;

-- Older app builds: same behaviour as before, now also recording preparation start times.
create or replace function public.accept_station_order(
    p_order_id uuid,
    p_station text
)
returns setof public.order_items
language plpgsql
security definer
set search_path = public
as $$
declare
    v_profile public.profiles;
    v_order public.orders;
begin
    v_profile := public.require_profile('kitchen');
    if p_station not in ('grill', 'fryer', 'pastry', 'bar') then
        raise exception 'Invalid station: %', p_station;
    end if;

    select * into v_order from public.orders
    where id = p_order_id and restaurant_id = v_profile.restaurant_id
    for update;
    if not found then
        raise exception 'Order not found';
    end if;
    if v_order.status = 'canceled' then
        raise exception 'Cannot accept items for a canceled order';
    end if;

    if v_order.status = 'preparing' then
        update public.order_items
        set status = 'preparing', preparing_at = coalesce(preparing_at, now()), updated_at = now()
        where order_id = p_order_id and station = p_station and status = 'pending';
        perform public.refresh_order_progress(p_order_id);
    end if;

    return query
        select * from public.order_items
        where order_id = p_order_id and station = p_station
        order by created_at asc;
end;
$$;

create or replace function public.mark_item_ready(
    p_item_id uuid
)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
    v_profile public.profiles;
    v_item public.order_items;
    v_order public.orders;
begin
    v_profile := public.require_profile('kitchen');

    select * into v_item from public.order_items
    where id = p_item_id and restaurant_id = v_profile.restaurant_id;
    if not found then
        raise exception 'Order item not found';
    end if;

    select * into v_order from public.orders
    where id = v_item.order_id and restaurant_id = v_profile.restaurant_id
    for update;
    if not found then
        raise exception 'Parent order not found';
    end if;
    if v_order.status = 'canceled' then
        raise exception 'Cannot mark item ready on a canceled order';
    end if;

    select * into v_item from public.order_items where id = p_item_id for update;
    if v_item.status = 'pending' then
        raise exception 'Accept the station order before marking items ready';
    end if;

    if v_item.status <> 'ready' and v_order.status = 'preparing' then
        update public.order_items
        set status = 'ready', ready_at = coalesce(ready_at, now()), updated_at = now()
        where id = p_item_id;
    end if;

    return public.refresh_order_progress(v_order.id);
end;
$$;

-- ============================================================================
-- CANCEL ORDER: returns ingredients to stock when nothing had been started yet
-- ============================================================================

create or replace function public.cancel_order(
    p_order_id uuid
)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
    v_profile public.profiles;
    v_order public.orders;
    v_started integer;
    v_mv record;
    v_new_stock numeric(12, 3);
begin
    v_profile := public.require_profile('controller');

    select * into v_order from public.orders
    where id = p_order_id and restaurant_id = v_profile.restaurant_id
    for update;
    if not found then
        raise exception 'Order not found';
    end if;
    if v_order.status = 'canceled' then
        return v_order;
    end if;
    if v_order.status = 'picked_up' then
        raise exception 'Cannot cancel an order that has already been picked up';
    end if;

    select count(*) into v_started from public.order_items
    where order_id = p_order_id and status <> 'pending';

    -- Nothing was cooked: put the ingredients back.
    if v_order.status = 'preparing' and v_started = 0 then
        for v_mv in
            select m.ingredient_id, -sum(m.change) as amount
            from public.inventory_movements m
            where m.order_id = p_order_id and m.reason = 'sale'
            group by m.ingredient_id
            order by m.ingredient_id
        loop
            update public.ingredients
            set stock = stock + v_mv.amount, updated_at = now()
            where id = v_mv.ingredient_id
            returning stock into v_new_stock;
            insert into public.inventory_movements (restaurant_id, ingredient_id, change, stock_after, reason, order_id, created_by)
            values (v_profile.restaurant_id, v_mv.ingredient_id, v_mv.amount, v_new_stock, 'cancel_return', p_order_id, v_profile.id);
        end loop;
    end if;

    update public.orders
    set status = 'canceled', canceled_at = coalesce(canceled_at, now()), updated_at = now()
    where id = p_order_id
    returning * into v_order;

    return v_order;
end;
$$;

-- ============================================================================
-- 1. MENU PRICE / AVAILABILITY (controller)
-- ============================================================================

create or replace function public.update_menu_item(
    p_item_id text,
    p_price numeric,
    p_prep_minutes integer,
    p_is_available boolean
)
returns public.menu_items
language plpgsql
security definer
set search_path = public
as $$
declare
    v_profile public.profiles;
    v_item public.menu_items;
begin
    v_profile := public.require_profile('controller');
    if p_price is null or p_price < 0 or p_price > 100000 then
        raise exception 'Price must be between 0 and 100,000';
    end if;
    if p_prep_minutes is null or p_prep_minutes < 1 or p_prep_minutes > 180 then
        raise exception 'Prep time must be between 1 and 180 minutes';
    end if;

    update public.menu_items
    set price = round(p_price, 2),
        prep_minutes = p_prep_minutes,
        is_available = coalesce(p_is_available, true),
        updated_at = now()
    where id = p_item_id and restaurant_id = v_profile.restaurant_id
    returning * into v_item;
    if not found then
        raise exception 'Menu item not found';
    end if;
    return v_item;
end;
$$;

-- ============================================================================
-- 5. INVENTORY ACTIONS (controller)
-- ============================================================================

-- p_mode 'restock' adds p_amount to stock; 'count' sets stock to a physical count of p_amount.
-- p_low_stock_level, when given, also updates the alert level.
create or replace function public.adjust_ingredient(
    p_ingredient_id text,
    p_mode text,
    p_amount numeric,
    p_low_stock_level numeric default null,
    p_note text default null
)
returns public.ingredients
language plpgsql
security definer
set search_path = public
as $$
declare
    v_profile public.profiles;
    v_ing public.ingredients;
    v_change numeric(12, 3);
begin
    v_profile := public.require_profile('controller');
    if p_mode not in ('restock', 'count', 'level') then
        raise exception 'Invalid inventory action: %', p_mode;
    end if;
    if p_mode <> 'level' and (p_amount is null or p_amount < 0 or p_amount > 1000000) then
        raise exception 'Enter an amount of 0 or more';
    end if;
    if p_mode = 'restock' and p_amount = 0 then
        raise exception 'Restock amount must be greater than 0';
    end if;
    if p_low_stock_level is not null and (p_low_stock_level < 0 or p_low_stock_level > 1000000) then
        raise exception 'Low-stock level must be 0 or more';
    end if;

    select * into v_ing from public.ingredients
    where id = p_ingredient_id and restaurant_id = v_profile.restaurant_id
    for update;
    if not found then
        raise exception 'Ingredient not found';
    end if;

    v_change := case p_mode
        when 'restock' then p_amount
        when 'count' then p_amount - v_ing.stock
        else 0
    end;

    update public.ingredients
    set stock = stock + v_change,
        low_stock_level = coalesce(p_low_stock_level, low_stock_level),
        updated_at = now()
    where id = p_ingredient_id
    returning * into v_ing;

    if v_change <> 0 then
        insert into public.inventory_movements (restaurant_id, ingredient_id, change, stock_after, reason, note, created_by)
        values (v_profile.restaurant_id, p_ingredient_id, v_change, v_ing.stock,
                case p_mode when 'restock' then 'restock' else 'count' end,
                nullif(btrim(coalesce(p_note, '')), ''), v_profile.id);
    end if;
    return v_ing;
end;
$$;

-- ============================================================================
-- 2. RESERVATION ACTIONS (controller)
-- ============================================================================

-- Creates (p_id null) or edits a reservation. Rejects a second active booking for the same
-- table within 2 hours.
create or replace function public.save_reservation(
    p_id uuid,
    p_guest_name text,
    p_table_number integer,
    p_reserved_for timestamptz,
    p_party_size integer,
    p_notes text default null
)
returns public.reservations
language plpgsql
security definer
set search_path = public
as $$
declare
    v_profile public.profiles;
    v_res public.reservations;
    v_clash public.reservations;
    v_name text := btrim(coalesce(p_guest_name, ''));
begin
    v_profile := public.require_profile('controller');
    if char_length(v_name) = 0 or char_length(v_name) > 80 then
        raise exception 'Enter the guest name (up to 80 characters)';
    end if;
    if p_table_number is null or p_table_number < 1 or p_table_number > 999 then
        raise exception 'Table number must be between 1 and 999';
    end if;
    if p_party_size is null or p_party_size < 1 or p_party_size > 50 then
        raise exception 'Number of guests must be between 1 and 50';
    end if;
    if p_reserved_for is null then
        raise exception 'Choose the reservation date and time';
    end if;
    if char_length(p_notes) > 300 then
        raise exception 'Notes must be 300 characters or fewer';
    end if;

    -- Serialize bookings per table so two staff cannot double-book it at once.
    perform pg_advisory_xact_lock(hashtextextended(v_profile.restaurant_id || ':table:' || p_table_number, 0));

    select * into v_clash from public.reservations
    where restaurant_id = v_profile.restaurant_id
      and table_number = p_table_number
      and status in ('booked', 'seated')
      and id is distinct from p_id
      and reserved_for > p_reserved_for - interval '2 hours'
      and reserved_for < p_reserved_for + interval '2 hours'
    order by reserved_for
    limit 1;
    if found then
        raise exception 'Table % is already reserved for % within 2 hours of that time', p_table_number, v_clash.guest_name;
    end if;

    if p_id is null then
        insert into public.reservations (restaurant_id, guest_name, table_number, reserved_for, party_size, notes, created_by)
        values (v_profile.restaurant_id, v_name, p_table_number, p_reserved_for, p_party_size,
                nullif(btrim(coalesce(p_notes, '')), ''), v_profile.id)
        returning * into v_res;
    else
        update public.reservations
        set guest_name = v_name,
            table_number = p_table_number,
            reserved_for = p_reserved_for,
            party_size = p_party_size,
            notes = nullif(btrim(coalesce(p_notes, '')), ''),
            updated_at = now()
        where id = p_id and restaurant_id = v_profile.restaurant_id
        returning * into v_res;
        if not found then
            raise exception 'Reservation not found';
        end if;
    end if;
    return v_res;
end;
$$;

create or replace function public.set_reservation_status(
    p_id uuid,
    p_status text
)
returns public.reservations
language plpgsql
security definer
set search_path = public
as $$
declare
    v_profile public.profiles;
    v_res public.reservations;
begin
    v_profile := public.require_profile('controller');
    if p_status not in ('booked', 'seated', 'canceled', 'no_show') then
        raise exception 'Invalid reservation status: %', p_status;
    end if;
    update public.reservations
    set status = p_status, updated_at = now()
    where id = p_id and restaurant_id = v_profile.restaurant_id
    returning * into v_res;
    if not found then
        raise exception 'Reservation not found';
    end if;
    return v_res;
end;
$$;

-- ============================================================================
-- 4 + 6. SALES REPORTS (controller). Sales = every order that was not canceled.
-- ============================================================================

-- Quantity and revenue per menu item in [p_from, p_to). Items with no sales are included
-- (quantity 0) so the least-selling products show up.
create or replace function public.sales_item_summary(
    p_from timestamptz,
    p_to timestamptz
)
returns table (
    menu_item_id text,
    menu_label text,
    station text,
    category text,
    quantity bigint,
    revenue numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_profile public.profiles;
begin
    v_profile := public.require_profile('controller');
    return query
        with sold as (
            select oi.menu_item_id as id, max(oi.menu_label) as label, max(oi.station) as station,
                sum(oi.quantity)::bigint as qty, sum(oi.quantity * oi.unit_price) as rev
            from public.order_items oi
            join public.orders o on o.id = oi.order_id
            where o.restaurant_id = v_profile.restaurant_id
              and o.status <> 'canceled'
              and o.created_at >= p_from and o.created_at < p_to
            group by oi.menu_item_id
        )
        select coalesce(m.id, s.id), coalesce(m.label, s.label), coalesce(m.station, s.station),
            coalesce(m.category, case when s.station = 'bar' then 'beverage' else 'food' end),
            coalesce(s.qty, 0)::bigint, coalesce(s.rev, 0)::numeric
        from (select * from public.menu_items where restaurant_id = v_profile.restaurant_id) m
        full join sold s on s.id = m.id
        order by 5 desc, 6 desc, 2 asc;
end;
$$;

-- Transactions, items sold and revenue per day / week / month in the restaurant's time zone.
create or replace function public.sales_report(
    p_from timestamptz,
    p_to timestamptz,
    p_bucket text,
    p_time_zone text default 'Asia/Manila'
)
returns table (
    period_start date,
    transactions bigint,
    items_sold bigint,
    revenue numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_profile public.profiles;
begin
    v_profile := public.require_profile('controller');
    if p_bucket not in ('day', 'week', 'month') then
        raise exception 'Invalid period: %', p_bucket;
    end if;
    if not exists (select 1 from pg_timezone_names where name = p_time_zone) then
        raise exception 'Unknown time zone: %', p_time_zone;
    end if;
    return query
        select date_trunc(p_bucket, o.created_at at time zone p_time_zone)::date,
            count(*)::bigint,
            coalesce(sum((select sum(oi.quantity) from public.order_items oi where oi.order_id = o.id)), 0)::bigint,
            coalesce(sum(o.total_amount), 0)::numeric
        from public.orders o
        where o.restaurant_id = v_profile.restaurant_id
          and o.status <> 'canceled'
          and o.created_at >= p_from and o.created_at < p_to
        group by 1
        order by 1;
end;
$$;

-- ============================================================================
-- GRANTS
-- ============================================================================

revoke all on function public.create_order(integer, jsonb, uuid, text[], text) from public, anon;
grant execute on function public.create_order(integer, jsonb, uuid, text[], text) to authenticated;

do $$
declare
    v_fn text;
begin
    foreach v_fn in array array[
        'public.set_station_status(uuid, text, text)',
        'public.accept_station_order(uuid, text)',
        'public.mark_item_ready(uuid)',
        'public.cancel_order(uuid)',
        'public.update_menu_item(text, numeric, integer, boolean)',
        'public.adjust_ingredient(text, text, numeric, numeric, text)',
        'public.save_reservation(uuid, text, integer, timestamptz, integer, text)',
        'public.set_reservation_status(uuid, text)',
        'public.sales_item_summary(timestamptz, timestamptz)',
        'public.sales_report(timestamptz, timestamptz, text, text)'
    ]
    loop
        execute format('revoke all on function %s from public, anon', v_fn);
        execute format('grant execute on function %s to authenticated', v_fn);
    end loop;
end;
$$;

-- ============================================================================
-- REALTIME: menu, stock and reservation changes reach open screens immediately
-- ============================================================================

do $$
declare
    v_table text;
begin
    foreach v_table in array array['menu_items', 'ingredients', 'reservations']
    loop
        if not exists (
            select 1 from pg_publication_tables
            where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
        ) then
            execute format('alter publication supabase_realtime add table public.%I', v_table);
        end if;
    end loop;
end;
$$;

commit;

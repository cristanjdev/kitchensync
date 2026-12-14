-- KitchenSync 360 - Waiter Accounts Without Email (Dec 2026)
-- Apply AFTER 20261214000000_watch_codes.sql. Safe to re-run.
--
-- The Controller adds, renames and removes waiters on the web dashboard's Watch Codes page.
-- A waiter is a name and a 6-digit watch code: no email, and no password to remember.
--
--   add_waiter(name)            Controller: creates the waiter's account and code.
--   rename_waiter(id, name)     Controller: changes a waiter's name.
--   remove_waiter(id)           Controller: the code stops working and the watch stops getting
--                               orders. Past orders keep the waiter's name.
--   list_waiter_codes()         now without email, and without removed waiters.
--
-- How an account works without email: Supabase Auth only signs people in with an email-shaped
-- login, so each waiter gets a hidden one under the reserved .invalid domain (no mail can ever be
-- sent there) and a random password nobody knows. watch_sign_in gives both to the watch only
-- after the right code, and sets a new random password each time.
--
-- Orders when there are several waiters:
--   create_order(..., p_waiter_id)   the Controller picks a waiter, or leaves it empty for Any
--                                    Waiter. With only one waiter, orders still go to them.
--   An Any Waiter order alerts every waiter's watch. The first waiter to accept it takes it:
--   acknowledge_order and mark_order_picked_up assign it to that waiter.

begin;

-- ============================================================================
-- 1. REMOVED WAITERS
-- ============================================================================

-- Removing keeps the profile, so past orders still show the waiter's name.
alter table public.profiles add column if not exists removed_at timestamptz;

-- A removed waiter's watch may still hold an access token for up to an hour. These helpers back
-- every row-level policy and staff function, so ignoring removed profiles cuts it off right away.
create or replace function public.current_user_restaurant_id()
returns text
language sql
stable
security definer
set search_path = public
as $$
    select restaurant_id from public.profiles where id = auth.uid() and removed_at is null;
$$;

create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
    select role from public.profiles where id = auth.uid() and removed_at is null;
$$;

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
    select * into v_profile from public.profiles where id = auth.uid() and removed_at is null;
    if not found then
        raise exception 'Unauthorized: profile not found for current user';
    end if;
    if p_role is not null and v_profile.role <> p_role then
        raise exception 'Forbidden: only the % role can do this (current role: %)', p_role, v_profile.role;
    end if;
    return v_profile;
end;
$$;

-- ============================================================================
-- 2. WAITER NAMES (internal)
-- ============================================================================

-- Trims the name and squeezes repeated spaces. The name is how the Controller tells waiters
-- apart, so it can't be blank.
create or replace function public.ks_clean_waiter_name(p_name text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
    v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
begin
    if v_name = '' then
        raise exception 'Enter the waiter''s name';
    end if;
    if char_length(v_name) > 40 then
        raise exception 'Keep the name to 40 characters or fewer';
    end if;
    if v_name ~ '[[:cntrl:]]' then
        raise exception 'The name has characters that can''t be used';
    end if;
    return v_name;
end;
$$;

revoke all on function public.ks_clean_waiter_name(text) from public, anon, authenticated;

-- Two waiters with the same name would be impossible to tell apart on the order screen.
create or replace function public.ks_require_free_waiter_name(
    p_restaurant_id text,
    p_name text,
    p_except_id uuid default null
)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_taken text;
begin
    select display_name into v_taken
    from public.profiles
    where restaurant_id = p_restaurant_id
      and role = 'waiter'
      and removed_at is null
      and lower(display_name) = lower(p_name)
      and (p_except_id is null or id <> p_except_id)
    limit 1;
    if v_taken is not null then
        raise exception 'There is already a waiter named %. Add a last name or an initial.', v_taken;
    end if;
end;
$$;

revoke all on function public.ks_require_free_waiter_name(text, text, uuid) from public, anon, authenticated;

-- ============================================================================
-- 3. CONTROLLER: ADD, RENAME, REMOVE, LIST
-- ============================================================================

-- Returns {"waiter_id": "...", "display_name": "...", "code": "482913"}.
create or replace function public.add_waiter(p_name text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
    v_me public.profiles;
    v_name text;
    v_id uuid := gen_random_uuid();
    v_email text;
    v_code text;
begin
    v_me := public.require_profile('controller');
    v_name := public.ks_clean_waiter_name(p_name);

    -- One waiter change at a time, so names stay unique and two new codes can't collide.
    perform pg_advisory_xact_lock(hashtext('ks360_waiter_codes'));
    perform public.ks_require_free_waiter_name(v_me.restaurant_id, v_name);

    -- The hidden sign-in email. Nobody sees or types it.
    v_email := 'waiter-' || replace(v_id::text, '-', '') || '@watch.kitchensync360.invalid';

    -- Same shape as accounts the Auth server creates. Token columns must be '' rather than NULL,
    -- or the Auth server fails to read the account at sign-in.
    insert into auth.users (
        instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
        confirmation_token, recovery_token, email_change_token_new, email_change
    ) values (
        '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
        -- A random password nobody knows; the watch gets a fresh one with each correct code.
        extensions.crypt(encode(extensions.gen_random_bytes(30), 'base64'), extensions.gen_salt('bf', 10)),
        now(),
        '{"provider": "email", "providers": ["email"]}'::jsonb,
        jsonb_build_object('display_name', v_name),
        now(), now(),
        '', '', '', ''
    );

    insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
    values (
        v_id::text,
        v_id,
        jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
        'email',
        now(), now()
    );

    insert into public.profiles (id, email, restaurant_id, role, display_name)
    values (v_id, v_email, v_me.restaurant_id, 'waiter', v_name);

    v_code := public.ks_new_waiter_code();
    insert into public.waiter_codes (waiter_id, restaurant_id, code, created_by)
    values (v_id, v_me.restaurant_id, v_code, v_me.id);

    return jsonb_build_object('waiter_id', v_id, 'display_name', v_name, 'code', v_code);
end;
$$;

revoke all on function public.add_waiter(text) from public, anon;
grant execute on function public.add_waiter(text) to authenticated;

create or replace function public.rename_waiter(p_waiter_id uuid, p_name text)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
    v_me public.profiles;
    v_waiter public.profiles;
    v_name text;
begin
    v_me := public.require_profile('controller');
    v_name := public.ks_clean_waiter_name(p_name);

    perform pg_advisory_xact_lock(hashtext('ks360_waiter_codes'));

    select * into v_waiter from public.profiles where id = p_waiter_id for update;
    if not found
        or v_waiter.restaurant_id <> v_me.restaurant_id
        or v_waiter.role <> 'waiter'
        or v_waiter.removed_at is not null then
        raise exception 'Waiter not found';
    end if;

    perform public.ks_require_free_waiter_name(v_me.restaurant_id, v_name, p_waiter_id);

    update public.profiles set display_name = v_name where id = p_waiter_id;
    update auth.users
    set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('display_name', v_name),
        updated_at = now()
    where id = p_waiter_id;
end;
$$;

revoke all on function public.rename_waiter(uuid, text) from public, anon;
grant execute on function public.rename_waiter(uuid, text) to authenticated;

create or replace function public.remove_waiter(p_waiter_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
    v_me public.profiles;
    v_waiter public.profiles;
begin
    v_me := public.require_profile('controller');

    perform pg_advisory_xact_lock(hashtext('ks360_waiter_codes'));

    select * into v_waiter from public.profiles where id = p_waiter_id for update;
    if not found
        or v_waiter.restaurant_id <> v_me.restaurant_id
        or v_waiter.role <> 'waiter'
        or v_waiter.removed_at is not null then
        raise exception 'Waiter not found';
    end if;

    update public.profiles set removed_at = now() where id = p_waiter_id;
    delete from public.waiter_codes where waiter_id = p_waiter_id;

    -- No new sign-ins (banned), and the watch's current session ends. Its last access token
    -- already reads nothing, because the helpers above ignore removed profiles.
    update auth.users
    set banned_until = now() + interval '100 years',
        updated_at = now()
    where id = p_waiter_id;
    delete from auth.sessions where user_id = p_waiter_id;

    -- Open orders go to Any Waiter, so the other waiters can take them.
    update public.orders
    set assigned_waiter_id = null,
        updated_at = now()
    where assigned_waiter_id = p_waiter_id
      and status in ('preparing', 'ready', 'acknowledged');
end;
$$;

revoke all on function public.remove_waiter(uuid) from public, anon;
grant execute on function public.remove_waiter(uuid) to authenticated;

-- The return columns changed (no email), so the old function has to go first.
drop function if exists public.list_waiter_codes();

create function public.list_waiter_codes()
returns table (
    waiter_id uuid,
    display_name text,
    code text,
    code_created_at timestamptz,
    last_used_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
    v_me public.profiles;
begin
    v_me := public.require_profile('controller');
    return query
        select p.id, p.display_name, c.code, c.created_at, c.last_used_at
        from public.profiles p
        left join public.waiter_codes c on c.waiter_id = p.id
        where p.role = 'waiter'
          and p.restaurant_id = v_me.restaurant_id
          and p.removed_at is null
        order by lower(p.display_name), p.created_at;
end;
$$;

revoke all on function public.list_waiter_codes() from public, anon;
grant execute on function public.list_waiter_codes() to authenticated;

-- Same as before, but a removed waiter can't get a new code.
create or replace function public.reset_waiter_code(p_waiter_id uuid)
returns text
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
    v_me public.profiles;
    v_waiter public.profiles;
    v_had_code boolean;
    v_code text;
begin
    v_me := public.require_profile('controller');

    select * into v_waiter from public.profiles where id = p_waiter_id;
    if not found or v_waiter.restaurant_id <> v_me.restaurant_id or v_waiter.removed_at is not null then
        raise exception 'Waiter not found';
    end if;
    if v_waiter.role <> 'waiter' then
        raise exception 'Sign-in codes are only for waiter accounts';
    end if;

    -- One code change at a time, so two changes can't hand out the same new code.
    perform pg_advisory_xact_lock(hashtext('ks360_waiter_codes'));

    v_had_code := exists (select 1 from public.waiter_codes where waiter_id = p_waiter_id);
    v_code := public.ks_new_waiter_code();

    insert into public.waiter_codes (waiter_id, restaurant_id, code, created_by)
    values (p_waiter_id, v_waiter.restaurant_id, v_code, v_me.id)
    on conflict (waiter_id) do update
        set code = excluded.code,
            restaurant_id = excluded.restaurant_id,
            created_at = now(),
            created_by = excluded.created_by,
            last_used_at = null;

    -- The old code may have been shared: end the waiter's sessions, so a watch signed in with it
    -- stops once its current access token runs out (within the hour) and asks for the new code.
    if v_had_code then
        delete from auth.sessions where user_id = p_waiter_id;
    end if;

    return v_code;
end;
$$;

-- ============================================================================
-- 4. WATCH SIGN-IN: skip removed and banned accounts
-- ============================================================================

-- Returns one of:
--   {"ok": true, "email": "...", "password": "..."}
--   {"ok": false, "error": "wrong_code"}
--   {"ok": false, "error": "too_many_tries", "retry_after_seconds": 540}
create or replace function public.watch_sign_in(p_code text, p_device text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
    v_code text := regexp_replace(coalesce(p_code, ''), '[^0-9]', '', 'g');
    v_device text := left(nullif(btrim(coalesce(p_device, '')), ''), 64);
    v_headers jsonb;
    v_ip text;
    v_fail_ip integer;
    v_fail_hour integer;
    v_fail_day integer;
    v_retry_at timestamptz;
    v_waiter_id uuid;
    v_email text;
    v_password text;
begin
    -- Malformed input can't match a code, so it is answered without counting as a try.
    if length(v_code) <> 6 then
        return jsonb_build_object('ok', false, 'error', 'wrong_code');
    end if;

    -- One attempt at a time, so a burst of parallel guesses can't slip past the limits.
    perform pg_advisory_xact_lock(hashtext('ks360_watch_sign_in'));

    begin
        v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
    exception when others then
        v_headers := null;
    end;
    v_ip := nullif(btrim(coalesce(
        v_headers->>'cf-connecting-ip',
        split_part(coalesce(v_headers->>'x-forwarded-for', ''), ',', 1)
    )), '');

    delete from public.watch_sign_in_attempts where created_at < now() - interval '30 days';

    select
        count(*) filter (where v_ip is not null and ip = v_ip and created_at > now() - interval '15 minutes'),
        count(*) filter (where created_at > now() - interval '1 hour'),
        count(*)
    into v_fail_ip, v_fail_hour, v_fail_day
    from public.watch_sign_in_attempts
    where not succeeded and created_at > now() - interval '1 day';

    -- When a limit is reached, the wait ends as the oldest wrong try in its window ages out.
    if v_fail_ip >= 8 then
        select min(created_at) + interval '15 minutes' into v_retry_at
        from public.watch_sign_in_attempts
        where not succeeded and ip = v_ip and created_at > now() - interval '15 minutes';
    end if;
    if v_fail_hour >= 40 then
        select greatest(v_retry_at, min(created_at) + interval '1 hour') into v_retry_at
        from public.watch_sign_in_attempts
        where not succeeded and created_at > now() - interval '1 hour';
    end if;
    if v_fail_day >= 150 then
        select greatest(v_retry_at, min(created_at) + interval '1 day') into v_retry_at
        from public.watch_sign_in_attempts
        where not succeeded and created_at > now() - interval '1 day';
    end if;
    if v_retry_at is not null then
        return jsonb_build_object(
            'ok', false,
            'error', 'too_many_tries',
            'retry_after_seconds', greatest(1, ceil(extract(epoch from (v_retry_at - now())))::integer)
        );
    end if;

    select c.waiter_id, u.email
    into v_waiter_id, v_email
    from public.waiter_codes c
    join public.profiles p on p.id = c.waiter_id and p.role = 'waiter' and p.removed_at is null
    join auth.users u on u.id = c.waiter_id
    where c.code = v_code
      and (u.banned_until is null or u.banned_until <= now());

    if v_waiter_id is null or v_email is null then
        insert into public.watch_sign_in_attempts (succeeded, ip, device) values (false, v_ip, v_device);
        return jsonb_build_object('ok', false, 'error', 'wrong_code');
    end if;

    -- 30 random bytes as URL-safe text (40 characters). Never stored: only its bcrypt hash is.
    v_password := translate(encode(extensions.gen_random_bytes(30), 'base64'), '+/=', '-_');
    update auth.users
    set encrypted_password = extensions.crypt(v_password, extensions.gen_salt('bf', 10)),
        updated_at = now()
    where id = v_waiter_id;

    update public.waiter_codes set last_used_at = now() where waiter_id = v_waiter_id;
    insert into public.watch_sign_in_attempts (succeeded, waiter_id, ip, device)
    values (true, v_waiter_id, v_ip, v_device);

    return jsonb_build_object('ok', true, 'email', v_email, 'password', v_password);
end;
$$;

-- ============================================================================
-- 5. ORDERS: CHOOSE A WAITER, OR ANY WAITER
-- ============================================================================

-- The new optional p_waiter_id changes the signature: drop the old one so calls aren't ambiguous.
-- Apps that don't send p_waiter_id keep working.
drop function if exists public.create_order(integer, jsonb, uuid, text[], text);

create or replace function public.create_order(
    p_table_number integer,
    p_items jsonb,
    p_request_id uuid,
    p_allergens text[] default '{}',
    p_allergy_notes text default null,
    p_waiter_id uuid default null
)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
    v_profile public.profiles;
    v_waiter_id uuid;
    v_waiter_count integer;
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

    -- Who gets the order: the waiter the Controller picked; otherwise the only waiter; otherwise
    -- Any Waiter (no waiter yet: every waiter's watch alerts, and the first to accept takes it).
    if p_waiter_id is not null then
        select id into v_waiter_id
        from public.profiles
        where id = p_waiter_id
          and restaurant_id = v_profile.restaurant_id
          and role = 'waiter'
          and removed_at is null;
        if v_waiter_id is null then
            raise exception 'That waiter was removed. Choose another waiter.';
        end if;
    else
        select count(*), (array_agg(id))[1]
        into v_waiter_count, v_waiter_id
        from public.profiles
        where restaurant_id = v_profile.restaurant_id and role = 'waiter' and removed_at is null;
        if v_waiter_count = 0 then
            raise exception 'Add a waiter on the Watch Codes page before sending orders';
        end if;
        if v_waiter_count > 1 then
            v_waiter_id := null;
        end if;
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

revoke all on function public.create_order(integer, jsonb, uuid, text[], text, uuid) from public, anon;
grant execute on function public.create_order(integer, jsonb, uuid, text[], text, uuid) to authenticated;

-- Accepting an Any Waiter order assigns it to that waiter. Row locks make two waiters accepting at
-- the same moment safe: the second one is told another waiter took it.
create or replace function public.acknowledge_order(p_order_id uuid)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
    v_profile public.profiles;
    v_order public.orders;
begin
    select * into v_profile from public.profiles where id = auth.uid() and removed_at is null;
    if not found then
        raise exception 'Unauthorized: profile not found';
    end if;

    if v_profile.role <> 'waiter' then
        raise exception 'Forbidden: only waiter role can acknowledge orders';
    end if;

    select * into v_order
    from public.orders
    where id = p_order_id
      and restaurant_id = v_profile.restaurant_id
    for update;

    if not found then
        raise exception 'Order not found';
    end if;

    if v_order.assigned_waiter_id is not null and v_order.assigned_waiter_id <> v_profile.id then
        if v_order.status in ('acknowledged', 'picked_up') then
            raise exception 'Another waiter already took this order';
        end if;
        raise exception 'This order is for another waiter';
    end if;

    if v_order.status = 'canceled' then
        raise exception 'Cannot acknowledge a canceled order';
    end if;

    -- Idempotent: repeating an already accepted acknowledgment returns the existing result.
    -- An accepted order with no waiter (its waiter was removed) goes to whoever accepts it now.
    if v_order.status = 'acknowledged' then
        if v_order.assigned_waiter_id is null then
            update public.orders
            set assigned_waiter_id = v_profile.id,
                updated_at = now()
            where id = p_order_id
            returning * into v_order;
        end if;
        return v_order;
    end if;

    if v_order.status <> 'ready' then
        raise exception 'Incompatible order state for acknowledgment: %', v_order.status;
    end if;

    update public.orders
    set status = 'acknowledged',
        assigned_waiter_id = v_profile.id,
        acknowledged_at = coalesce(acknowledged_at, now()),
        updated_at = now()
    where id = p_order_id
    returning * into v_order;

    return v_order;
end;
$$;

create or replace function public.mark_order_picked_up(p_order_id uuid)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
    v_profile public.profiles;
    v_order public.orders;
begin
    select * into v_profile from public.profiles where id = auth.uid() and removed_at is null;
    if not found then
        raise exception 'Unauthorized: profile not found';
    end if;

    if v_profile.role <> 'waiter' then
        raise exception 'Forbidden: only waiter role can confirm order pickup';
    end if;

    select * into v_order
    from public.orders
    where id = p_order_id
      and restaurant_id = v_profile.restaurant_id
    for update;

    if not found then
        raise exception 'Order not found';
    end if;

    if v_order.assigned_waiter_id is not null and v_order.assigned_waiter_id <> v_profile.id then
        if v_order.status = 'picked_up' then
            raise exception 'Another waiter already picked up this order';
        end if;
        raise exception 'This order is for another waiter';
    end if;

    if v_order.status = 'canceled' then
        raise exception 'Cannot pick up a canceled order';
    end if;

    -- Idempotent: repeating pickup returns the existing result
    if v_order.status = 'picked_up' then
        return v_order;
    end if;

    if v_order.status <> 'acknowledged' then
        raise exception 'Order must be acknowledged before pickup (current state: %)', v_order.status;
    end if;

    update public.orders
    set status = 'picked_up',
        assigned_waiter_id = v_profile.id,
        picked_up_at = coalesce(picked_up_at, now()),
        updated_at = now()
    where id = p_order_id
    returning * into v_order;

    return v_order;
end;
$$;

commit;

-- Tell the API about the new and changed functions now, not at its next schema refresh.
notify pgrst, 'reload schema';

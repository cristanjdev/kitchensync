-- KitchenSync 360 - DEMO sales history (optional). Run as the database owner (psql / SQL editor).
--
-- Adds ~45 days of completed (picked-up) orders so the Sales screens have data to show.
-- Re-running replaces the previous demo history. These orders do NOT touch inventory.
-- Every demo order is tagged in request_items, so it can be removed at any time with:
--
--     delete from public.orders where request_items @> '{"demo_history": true}';
--
begin;

delete from public.orders where request_items @> '{"demo_history": true}';

do $$
declare
    v_tz constant text := 'Asia/Manila';
    v_days constant integer := 45;
    v_waiter uuid;
    v_controller uuid;
    v_restaurant text;
    v_day date;
    v_orders integer;
    v_created timestamptz;
    v_order_id uuid;
    v_lines integer;
    v_item record;
    v_qty integer;
    v_total numeric(10, 2);
    v_prep integer;
    v_weekend boolean;
begin
    perform setseed(0.36);

    select id, restaurant_id into v_controller, v_restaurant
    from public.profiles where role = 'controller' order by created_at limit 1;
    select id into v_waiter
    from public.profiles where role = 'waiter' and restaurant_id = v_restaurant order by created_at limit 1;
    if v_controller is null or v_waiter is null then
        raise exception 'Create the controller and waiter accounts first (supabase/seed.sql)';
    end if;

    for d in reverse v_days..1 loop
        v_day := (now() at time zone v_tz)::date - d;
        v_weekend := extract(isodow from v_day) >= 5;
        -- Busier on Friday-Sunday, with a gentle upward trend over the period.
        v_orders := (case when v_weekend then 14 else 8 end) + floor(random() * 6)::integer + ((v_days - d) / 12);

        for n in 1..v_orders loop
            -- Lunch (11-14h) and dinner (17-21h) rushes, local time.
            v_created := ((v_day + (case when random() < 0.4 then time '11:00' else time '17:00' end)
                          + make_interval(mins => floor(random() * 240)::integer)) at time zone v_tz);

            insert into public.orders (
                restaurant_id, table_number, assigned_waiter_id, status, created_by, request_items,
                created_at, updated_at
            ) values (
                v_restaurant, 1 + floor(random() * 20)::integer, v_waiter, 'picked_up', v_controller,
                '{"demo_history": true}'::jsonb, v_created, v_created
            )
            returning id into v_order_id;

            -- 1-4 different dishes; popular items (low sort_order weight) come up more often.
            v_lines := 1 + floor(random() * 4)::integer;
            v_total := 0;
            v_prep := 0;
            for v_item in
                select m.*
                from public.menu_items m
                where m.restaurant_id = v_restaurant
                order by random() * (case m.id
                    when 'grill_chicken' then 0.35 when 'fryer_fries' then 0.3 when 'grill_burger' then 0.4
                    when 'bar_iced_tea' then 0.35 when 'bar_mango_shake' then 0.5 when 'bar_soft_drink' then 0.5
                    when 'pastry_choco_cake' then 0.6 when 'grill_salmon' then 0.9 when 'pastry_apple_tart' then 1.6
                    when 'fryer_croquettes' then 1.4 when 'bar_water' then 1.3 else 1 end)
                limit v_lines
            loop
                v_qty := 1 + floor(random() * random() * 3)::integer;
                v_prep := greatest(v_prep, v_item.prep_minutes);
                insert into public.order_items (
                    order_id, restaurant_id, menu_item_id, menu_label, quantity, station, unit_price,
                    status, created_at, preparing_at, ready_at, updated_at
                ) values (
                    v_order_id, v_restaurant, v_item.id, v_item.label, v_qty, v_item.station, v_item.price,
                    'ready', v_created, v_created + interval '2 minutes',
                    v_created + make_interval(mins => v_item.prep_minutes + 2), v_created
                );
                v_total := v_total + v_qty * v_item.price;
            end loop;

            update public.orders
            set total_amount = v_total,
                preparing_at = v_created + interval '2 minutes',
                estimated_ready_at = v_created + make_interval(mins => v_prep + 2),
                ready_at = v_created + make_interval(mins => v_prep + 1 + floor(random() * 6)::integer),
                acknowledged_at = v_created + make_interval(mins => v_prep + 7, secs => floor(random() * 40)::integer),
                picked_up_at = v_created + make_interval(mins => v_prep + 8, secs => floor(random() * 90)::integer),
                updated_at = v_created + make_interval(mins => v_prep + 9)
            where id = v_order_id;
        end loop;
    end loop;
end;
$$;

commit;

select count(*) as demo_orders, sum(total_amount) as demo_revenue
from public.orders where request_items @> '{"demo_history": true}';

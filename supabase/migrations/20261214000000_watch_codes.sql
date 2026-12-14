-- KitchenSync 360 - Watch Sign-In Codes (v1.3.0, Dec 2026)
-- Apply AFTER the earlier migrations. Safe to re-run.
--
-- Waiters sign in on their watch with a 6-digit code instead of an email and password.
--
--   waiter_codes             one code per waiter. Not reachable through the API; only the
--                            functions below read or change it.
--   watch_sign_in_attempts   every code attempt: wrong codes are rate limited, and the rows
--                            are an audit trail (kept 30 days).
--   list_waiter_codes()      Controller: the restaurant's waiters and their codes.
--   reset_waiter_code(id)    Controller: create a waiter's code, or replace it. Replacing a
--                            code also signs that waiter out, so a leaked code can't be used
--                            and a watch signed in with it stops within the hour.
--   watch_sign_in(code)      Watch, before sign-in (anon): checks the code and, if it is right,
--                            returns the waiter's email and a new random password. The watch
--                            trades them for a normal session straight away and keeps neither.
--
-- Why a password: only the Auth server can create sessions, and it accepts a password. Setting a
-- fresh random one on every correct code means no password is ever stored or reused. Side effect:
-- after a code sign-in, any password the waiter account had before no longer works.
--
-- Wrong-code limits (6 digits = 1,000,000 possible codes):
--   8 per 15 minutes from one network, 40 per hour and 150 per day in total.

begin;

-- ============================================================================
-- 1. TABLES
-- ============================================================================

create table if not exists public.waiter_codes (
    waiter_id uuid primary key references public.profiles(id) on delete cascade,
    restaurant_id text not null,
    code text not null unique check (code ~ '^[0-9]{6}$'),
    created_at timestamptz not null default now(),
    created_by uuid references public.profiles(id) on delete set null,
    last_used_at timestamptz
);

create table if not exists public.watch_sign_in_attempts (
    id bigint generated always as identity primary key,
    created_at timestamptz not null default now(),
    succeeded boolean not null,
    waiter_id uuid references public.profiles(id) on delete set null,
    ip text,
    device text
);

create index if not exists idx_watch_sign_in_attempts_created_at
    on public.watch_sign_in_attempts(created_at desc);

-- RLS on with no policies: nothing in these tables is readable or writable through the API.
alter table public.waiter_codes enable row level security;
alter table public.watch_sign_in_attempts enable row level security;
revoke all on public.waiter_codes from anon, authenticated;
revoke all on public.watch_sign_in_attempts from anon, authenticated;

-- ============================================================================
-- 2. CODE GENERATOR (internal)
-- ============================================================================

-- A random 6-digit code no other waiter has. Skips codes that look made up (111111, 123456).
create or replace function public.ks_new_waiter_code()
returns text
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
    v_bytes bytea;
    v_number bigint;
    v_code text;
begin
    loop
        v_bytes := extensions.gen_random_bytes(4);
        v_number := get_byte(v_bytes, 0)::bigint * 16777216
                  + get_byte(v_bytes, 1) * 65536
                  + get_byte(v_bytes, 2) * 256
                  + get_byte(v_bytes, 3);
        -- Rejection sampling keeps every code equally likely.
        continue when v_number >= 4294000000;
        v_code := lpad((v_number % 1000000)::text, 6, '0');
        continue when v_code ~ '^(.)\1{5}$';
        continue when v_code in ('012345', '123456', '234567', '345678', '456789',
                                 '987654', '876543', '765432', '654321', '543210');
        continue when exists (select 1 from public.waiter_codes c where c.code = v_code);
        return v_code;
    end loop;
end;
$$;

revoke all on function public.ks_new_waiter_code() from public, anon, authenticated;

-- ============================================================================
-- 3. CONTROLLER FUNCTIONS
-- ============================================================================

create or replace function public.list_waiter_codes()
returns table (
    waiter_id uuid,
    display_name text,
    email text,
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
        select p.id, p.display_name, p.email, c.code, c.created_at, c.last_used_at
        from public.profiles p
        left join public.waiter_codes c on c.waiter_id = p.id
        where p.role = 'waiter'
          and p.restaurant_id = v_me.restaurant_id
        order by lower(p.display_name), lower(p.email);
end;
$$;

revoke all on function public.list_waiter_codes() from public, anon;
grant execute on function public.list_waiter_codes() to authenticated;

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
    if not found or v_waiter.restaurant_id <> v_me.restaurant_id then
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

revoke all on function public.reset_waiter_code(uuid) from public, anon;
grant execute on function public.reset_waiter_code(uuid) to authenticated;

-- ============================================================================
-- 4. WATCH SIGN-IN (anon)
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
    join public.profiles p on p.id = c.waiter_id and p.role = 'waiter'
    join auth.users u on u.id = c.waiter_id
    where c.code = v_code;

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

revoke all on function public.watch_sign_in(text, text) from public;
grant execute on function public.watch_sign_in(text, text) to anon, authenticated;

commit;

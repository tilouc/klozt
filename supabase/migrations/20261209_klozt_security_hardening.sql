-- Idempotent, self-contained security hardening migration for klozt.
-- Safe to run directly in the Supabase SQL Editor (even if earlier column migrations
-- have not been applied yet).
--
-- Hardens:
--   1. Ensures latest profile/vault columns exist idempotently.
--   2. Explicit privilege revocations on profiles / vault_items for public & anon roles,
--      plus RLS enforcement for authenticated owners only.
--   3. Pinned search_path = '' on trigger function klozt_touch_updated_at().
--   4. Defense-in-depth CHECK constraints (biometric bounds, text lengths, safe URL/image schemes).
--   5. Persistent per-user rate limiting table + SECURITY DEFINER RPC for klozt-proxy.

alter table public.profiles
  add column if not exists shoe_size_eu text not null default '',
  add column if not exists fit_preference text not null default 'regular',
  add column if not exists foot_length_cm numeric;

alter table public.vault_items
  add column if not exists garment_image_url text,
  add column if not exists styling_note text,
  add column if not exists is_suggestion boolean not null default false,
  add column if not exists category text not null default 'tops';

revoke all on table public.profiles from public, anon;
revoke all on table public.vault_items from public, anon;

alter table public.profiles enable row level security;
alter table public.vault_items enable row level security;

-- Pin search_path on trigger function to prevent search_path hijacking.
create or replace function public.klozt_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- Defense-in-depth CHECK constraints (NOT VALID preserves existing rows while strictly
-- enforcing all constraints on every new INSERT / UPDATE).
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_height_range_check' and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_height_range_check
      check (height is null or (height >= 50 and height <= 280)) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_weight_range_check' and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_weight_range_check
      check (weight is null or (weight >= 20 and weight <= 400)) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_foot_length_range_check' and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_foot_length_range_check
      check (foot_length_cm is null or (foot_length_cm >= 10 and foot_length_cm <= 45)) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_base_avatar_url_safe_check' and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_base_avatar_url_safe_check
      check (
        base_avatar_url is null
        or base_avatar_url = ''
        or (
          base_avatar_url ~* '^(https://|data:image/(jpeg|jpg|png|webp|gif|avif|bmp);base64,)'
          and length(base_avatar_url) <= 12582912
        )
      ) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'vault_items_title_len_check' and conrelid = 'public.vault_items'::regclass
  ) then
    alter table public.vault_items
      add constraint vault_items_title_len_check
      check (char_length(title) between 1 and 300) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'vault_items_size_len_check' and conrelid = 'public.vault_items'::regclass
  ) then
    alter table public.vault_items
      add constraint vault_items_size_len_check
      check (char_length(size) <= 64) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'vault_items_product_url_safe_check' and conrelid = 'public.vault_items'::regclass
  ) then
    alter table public.vault_items
      add constraint vault_items_product_url_safe_check
      check (
        product_url = ''
        or (product_url ~* '^https?://' and length(product_url) <= 4096)
      ) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'vault_items_garment_image_url_safe_check' and conrelid = 'public.vault_items'::regclass
  ) then
    alter table public.vault_items
      add constraint vault_items_garment_image_url_safe_check
      check (
        garment_image_url is null
        or garment_image_url = ''
        or (
          garment_image_url ~* '^(https?://|data:image/(jpeg|jpg|png|webp|gif|avif|bmp);base64,)'
          and length(garment_image_url) <= 12582912
        )
      ) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'vault_items_tryon_image_url_safe_check' and conrelid = 'public.vault_items'::regclass
  ) then
    alter table public.vault_items
      add constraint vault_items_tryon_image_url_safe_check
      check (
        tryon_image_url = ''
        or (
          tryon_image_url ~* '^(https?://|data:image/(jpeg|jpg|png|webp|gif|avif|bmp);base64,)'
          and length(tryon_image_url) <= 12582912
        )
      ) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'vault_items_category_check' and conrelid = 'public.vault_items'::regclass
  ) then
    alter table public.vault_items
      add constraint vault_items_category_check
      check (category in ('tops', 'bottoms', 'shoes', 'accessories')) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'vault_items_no_weapons_check' and conrelid = 'public.vault_items'::regclass
  ) then
    alter table public.vault_items
      add constraint vault_items_no_weapons_check
      check (
        not (
          title ~* '\m(handguns?|firearms?|shotguns?|assault\s+rifles?|sniper\s+rifles?|glock|beretta|kalashnikov|ar-?15|ak-?47|ak-?74|ammunition|ammo|gunpowder|silencers?|suppressors?|tasers?|brass\s+knuckles|switchblades?|crossbows?|grenades?|explosives?|airsoft\s+(?:gun|rifle|pistol)|bb\s+guns?|armes?\s+[àa]\s+feu|pistolets?|fusils?|carabines?|munitions?|armureries?)\M'
        )
      ) not valid;
  end if;
end $$;

create index if not exists vault_items_user_category_idx
  on public.vault_items (user_id, category, id desc);

-- Persistent cross-isolate rate limit table for klozt-proxy.
-- Locked down with RLS and zero direct client table privileges; mutated only via SECURITY DEFINER RPC.
create table if not exists public.proxy_rate_limits (
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null,
  window_start timestamptz not null,
  request_count integer not null default 1 check (request_count >= 0),
  primary key (user_id, action, window_start)
);

alter table public.proxy_rate_limits enable row level security;
revoke all on table public.proxy_rate_limits from public, anon, authenticated;

create or replace function public.klozt_check_rate_limit(
  p_action text,
  p_window_seconds integer default 600,
  p_max_requests integer default 30
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_action text := left(coalesce(nullif(trim(p_action), ''), 'default'), 32);
  v_window_sec integer := greatest(10, least(86400, coalesce(p_window_seconds, 600)));
  v_max_req integer := greatest(1, least(1000, coalesce(p_max_requests, 30)));
  v_now timestamptz := now();
  v_window_start timestamptz;
  v_window_end timestamptz;
  v_count integer;
begin
  if v_uid is null then
    raise exception 'unauthorized';
  end if;

  v_window_start := to_timestamp(floor(extract(epoch from v_now) / v_window_sec) * v_window_sec);
  v_window_end := v_window_start + make_interval(secs => v_window_sec);

  -- Prune stale rate-limit windows older than 24h for this user.
  delete from public.proxy_rate_limits
  where user_id = v_uid
    and window_start < (v_now - interval '24 hours');

  insert into public.proxy_rate_limits (user_id, action, window_start, request_count)
  values (v_uid, v_action, v_window_start, 1)
  on conflict (user_id, action, window_start)
  do update set request_count = public.proxy_rate_limits.request_count + 1
  returning request_count into v_count;

  return jsonb_build_object(
    'allowed', v_count <= v_max_req,
    'remaining', greatest(0, v_max_req - v_count),
    'retry_after_seconds', greatest(1, ceil(extract(epoch from (v_window_end - v_now)))::integer)
  );
end;
$$;

revoke all on function public.klozt_check_rate_limit(text, integer, integer) from public, anon;
grant execute on function public.klozt_check_rate_limit(text, integer, integer) to authenticated;

notify pgrst, 'reload schema';

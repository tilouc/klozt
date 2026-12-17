-- Idempotent migration: fit preference column, updated_at trigger, and duplicate-lookup index.
-- Safe to run repeatedly in the Supabase SQL Editor after 20261204_klozt_stylist_upgrade.sql.

alter table public.profiles
  add column if not exists fit_preference text not null default 'regular',
  add column if not exists foot_length_cm numeric;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_fit_preference_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_fit_preference_check
      check (fit_preference in ('fitted', 'regular', 'relaxed'));
  end if;
end $$;

create or replace function public.klozt_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row
  execute function public.klozt_touch_updated_at();

create index if not exists vault_items_user_url_idx
  on public.vault_items (user_id, product_url)
  where product_url <> '';

notify pgrst, 'reload schema';

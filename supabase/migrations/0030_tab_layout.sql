-- =============================================================================
-- danna migration 0030: where the tabs sit, kept on the profile (the same SQL as the end of supabase/schema.sql).
--
-- Run it in the Supabase dashboard: SQL Editor -> New query -> paste this whole file -> Run.
-- It is safe to run again. Run migration 0029 first. The same change ends supabase/schema.sql for new projects.
--
-- What it adds. A tab_layout column on profiles: 'bottom' (the default, under the screen), 'top' (in the title bar) or
-- 'sidebar' (a column of icons at the left). Only the owner of a profile can change it, and only to one of those three
-- values. No row is deleted, and the other values of each profile are kept.
-- =============================================================================

alter table public.profiles
  add column if not exists tab_layout text not null default 'bottom';

alter table public.profiles
  drop constraint if exists profiles_tab_layout_check,
  add constraint profiles_tab_layout_check check (tab_layout in ('bottom', 'top', 'sidebar'));

grant update (tab_layout) on public.profiles to authenticated;

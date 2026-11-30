alter table public.profiles
  add column if not exists annee integer;

alter table public.profiles
  add constraint profiles_annee_bm4_range
  check (annee is null or annee between 2000 and 2100);

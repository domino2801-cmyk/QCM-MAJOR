alter table public.profiles
  add column if not exists annee integer;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_annee_bm4_range'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_annee_bm4_range
      check (annee is null or annee between 2000 and 2100);
  end if;
end
$$;

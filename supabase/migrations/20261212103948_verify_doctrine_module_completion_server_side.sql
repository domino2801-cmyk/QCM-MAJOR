begin;

-- Validation serveur des modules DOCTRINE 1 à 3.
-- Les événements module_completed 4 à 7 restent produits par leurs mécanismes
-- serveur existants (fiches, QCM, CV et RETEX).
create or replace function public.verify_doctrine_module_completion(p_module_id text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_user_id uuid := auth.uid();
    v_concours text := 'BM4';
    v_voie text;
begin
    if v_user_id is null then
        raise exception 'Authentication required' using errcode = '42501';
    end if;

    if p_module_id is null or p_module_id not in ('1', '2', '3') then
        raise exception 'Module non pris en charge par cette validation serveur.'
            using errcode = '22023';
    end if;

    if coalesce(
        (auth.jwt() -> 'app_metadata' ->> 'role') in ('admin', 'guide', 'officier_guide')
        or (auth.jwt() -> 'app_metadata' ->> 'bm4_admin') in ('true', '1'),
        false
    ) then
        raise exception 'Candidate access required' using errcode = '42501';
    end if;

    perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(v_user_id::text || ':doctrine-module:' || p_module_id, 0)
    );

    select upper(coalesce(nullif(btrim(p.concours), ''), 'BM4')), p.voie
      into v_concours, v_voie
      from public.profiles p
     where p.id = v_user_id;

    if p_module_id in ('1', '2') and not exists (
        select 1
          from public.doctrine_document_views d
         where d.user_id = v_user_id
           and d.module_id = p_module_id
           and d.event_type = 'open'
    ) then
        return false;
    end if;

    -- Le module 3 est validé automatiquement à son ouverture. La création
    -- du démarrage et de la validation est atomique côté serveur.
    if p_module_id = '3' and not exists (
        select 1
          from public.doctrine_progress_events e
         where e.user_id = v_user_id
           and e.event_type = 'module_started'
           and e.module_id = '3'
    ) then
        insert into public.doctrine_progress_events(event_type, module_id, concours, voie)
        values ('module_started', '3', v_concours, v_voie);
    end if;

    if not exists (
        select 1
          from public.doctrine_progress_events e
         where e.user_id = v_user_id
           and e.event_type = 'module_completed'
           and e.module_id = p_module_id
    ) then
        insert into public.doctrine_progress_events(event_type, module_id, concours, voie)
        values ('module_completed', p_module_id, v_concours, v_voie);
    end if;

    return true;
end;
$function$;

revoke all on function public.verify_doctrine_module_completion(text) from public, anon;
grant execute on function public.verify_doctrine_module_completion(text) to authenticated;

notify pgrst, 'reload schema';
commit;
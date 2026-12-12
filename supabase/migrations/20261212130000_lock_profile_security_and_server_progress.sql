begin;

-- QCM-MAJOR / projet Supabase partagé :
-- verrouille les attributs de sécurité des profils sans retirer les opérations
-- d'administration légitimes ni désactiver RLS.

create or replace function public.profiles_guard_privileged_fields()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
    -- Une requête sans identité utilisateur n'est autorisée que depuis un rôle
    -- serveur de confiance (trigger Auth, migration ou backend service_role).
    if auth.uid() is null then
        if current_user in ('postgres', 'supabase_admin', 'service_role') then
            return new;
        end if;
        raise exception 'Authentication required to modify a profile.'
            using errcode = '42501';
    end if;

    -- Les administrateurs conservent leurs capacités d'administration.
    if public.doctrine_is_admin() then
        return new;
    end if;

    if tg_op = 'INSERT' then
        -- Un compte créé depuis le navigateur ne peut pas s'attribuer de rôle,
        -- de spécialité ou de rattachement privilégié.
        new.role := 'candidat';
        new.speciality := null;
        new.specialite := null;
        new.code_guide := null;
        new.codes_suivis := '{}'::text[];
        new.progression_modules := jsonb_build_object(
            'mod1', false, 'mod2', false, 'mod3', false, 'mod4', false,
            'mod5', false, 'mod6', false, 'mod7', false, 'mod8', false
        );
        return new;
    end if;

    -- Les attributs sensibles ne peuvent être modifiés que par un administrateur.
    if new.id is distinct from old.id
       or new.email is distinct from old.email
       or new.role is distinct from old.role
       or new.speciality is distinct from old.speciality
       or new.specialite is distinct from old.specialite
       or new.code_guide is distinct from old.code_guide
       or new.codes_suivis is distinct from old.codes_suivis
       or new.progression_modules is distinct from old.progression_modules
       or new.concours is distinct from old.concours
       or new.voie is distinct from old.voie
       or new.annee is distinct from old.annee then
        raise exception 'Modification réservée à l’administration : attribut de sécurité du profil.'
            using errcode = '42501';
    end if;

    return new;
end;
$function$;

-- On retire les privilèges de structure de table au navigateur.
-- Les droits SELECT/INSERT/UPDATE/DELETE restent soumis aux politiques RLS.
revoke all on table public.profiles from public, anon;
grant select, insert, update, delete on table public.profiles to authenticated;
revoke truncate, references, trigger on table public.profiles from authenticated;

-- Un candidat peut toujours déclarer une activité non validante.
-- Seul le serveur peut inscrire un événement qui valide un module.
drop policy if exists "doctrine_progress_events_candidate_insert"
    on public.doctrine_progress_events;

create policy "doctrine_progress_events_candidate_insert"
on public.doctrine_progress_events
for insert
to authenticated
with check (
    user_id = (select auth.uid())
    and event_type is distinct from 'module_completed'
    and not coalesce(
        (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
        or (auth.jwt() -> 'app_metadata' ->> 'bm4_admin') in ('true', '1'),
        false
    )
);

-- Défense en profondeur : RLS reste activé sur les deux tables.
alter table public.profiles enable row level security;
alter table public.doctrine_progress_events enable row level security;

notify pgrst, 'reload schema';

commit;

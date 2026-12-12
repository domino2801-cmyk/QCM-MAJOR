begin;

-- Les tentatives et leurs réponses sont enregistrées côté serveur.
-- Pas de FK vers question_bank pour préserver l'historique si un admin retire une question.
create table if not exists public.quiz_attempts (
    id uuid primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    created_at timestamptz not null default now(),
    finalized_at timestamptz
);

create table if not exists public.quiz_attempt_answers (
    attempt_id uuid not null references public.quiz_attempts(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    question_id bigint not null,
    theme_id bigint,
    selected_index integer check (selected_index between 0 and 3),
    correct_index integer not null check (correct_index between 0 and 3),
    correct_answer text not null,
    is_correct boolean not null,
    answered_at timestamptz not null default now(),
    primary key (attempt_id, question_id)
);

alter table public.quiz_attempts enable row level security;
alter table public.quiz_attempt_answers enable row level security;
revoke all on table public.quiz_attempts from public, anon, authenticated;
revoke all on table public.quiz_attempt_answers from public, anon, authenticated;

-- Remplace la correction isolée par une correction rattachée à une tentative.
-- Le contrôle anti-sondage de 24 h existant est conservé.
drop function if exists public.grade_question_answer(text, integer);

create function public.grade_question_answer(
    p_question_id text,
    p_selected_index integer,
    p_attempt_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_user_id uuid := auth.uid();
    v_question_id bigint;
    v_theme_id bigint;
    v_correct_index integer;
    v_correct_answer text;
    v_claimed_question_id bigint;
    v_existing_selected integer;
    v_existing_correct boolean;
    v_existing_correct_index integer;
    v_existing_correct_answer text;
begin
    if v_user_id is null then
        raise exception 'Authentication required' using errcode = '42501';
    end if;

    if p_attempt_id is null
       or p_question_id is null
       or p_question_id !~ '^[0-9]{1,19}$'
       or (p_selected_index is not null and (p_selected_index < 0 or p_selected_index > 3)) then
        raise exception 'A valid attempt, question and answer are required' using errcode = '22023';
    end if;

    insert into public.quiz_attempts(id, user_id)
    values (p_attempt_id, v_user_id)
    on conflict (id) do nothing;

    perform 1
      from public.quiz_attempts t
     where t.id = p_attempt_id
       and t.user_id = v_user_id
       and t.finalized_at is null
     for update;
    if not found then
        raise exception 'Quiz attempt is invalid or already finalized' using errcode = '42501';
    end if;

    -- Rend les retries réseau idempotents, sans permettre de changer une réponse déjà déposée.
    select a.selected_index, a.is_correct, a.correct_index, a.correct_answer
      into v_existing_selected, v_existing_correct, v_existing_correct_index, v_existing_correct_answer
      from public.quiz_attempt_answers a
     where a.attempt_id = p_attempt_id
       and a.user_id = v_user_id
       and a.question_id::text = p_question_id;

    if found then
        if v_existing_selected is distinct from p_selected_index then
            raise exception 'ANSWER_ALREADY_RECORDED' using errcode = '23505';
        end if;
        return jsonb_build_object('is_correct', v_existing_correct, 'correct_index', v_existing_correct_index, 'correct_answer', v_existing_correct_answer);
    end if;

    if exists (
        select 1 from public.quiz_results r
         where r.id = p_attempt_id and r.user_id = v_user_id
    ) then
        raise exception 'QUIZ_ATTEMPT_ALREADY_FINALIZED' using errcode = '23505';
    end if;

    select q.id, q.theme_id,
        case
            when length(q.correct_answer) = 1 and q.correct_answer between '1' and '4' then q.correct_answer::integer - 1
            when q.correct_answer = q.answer_1 then 0
            when q.correct_answer = q.answer_2 then 1
            when q.correct_answer = q.answer_3 then 2
            when q.correct_answer = q.answer_4 then 3
            else null
        end,
        case
            when length(q.correct_answer) = 1 and q.correct_answer between '1' and '4' then
                case q.correct_answer::integer
                    when 1 then q.answer_1 when 2 then q.answer_2
                    when 3 then q.answer_3 when 4 then q.answer_4
                end
            when q.correct_answer = q.answer_1 then q.answer_1
            when q.correct_answer = q.answer_2 then q.answer_2
            when q.correct_answer = q.answer_3 then q.answer_3
            when q.correct_answer = q.answer_4 then q.answer_4
            else null
        end
      into v_question_id, v_theme_id, v_correct_index, v_correct_answer
      from public.question_bank q
     where q.id::text = p_question_id
       and q.active is true;

    if not found then
        raise exception 'Active question not found' using errcode = 'P0002';
    end if;
    if v_correct_index is null or v_correct_answer is null or btrim(v_correct_answer) = '' then
        raise exception 'Question correction is missing or invalid' using errcode = '22023';
    end if;

    -- Limitation anti-extraction existante : une question par compte sur 24 h.
    insert into public.question_answer_attempts (user_id, question_id, attempted_at)
    values (v_user_id, v_question_id, now())
    on conflict (user_id, question_id) do update
       set attempted_at = excluded.attempted_at
     where public.question_answer_attempts.attempted_at <= now() - interval '24 hours'
    returning question_id into v_claimed_question_id;

    if not found then
        raise exception 'QUESTION_COOLDOWN' using errcode = 'P0001';
    end if;

    v_existing_correct := p_selected_index is not null and p_selected_index = v_correct_index;

    insert into public.quiz_attempt_answers (
        attempt_id, user_id, question_id, theme_id, selected_index,
        correct_index, correct_answer, is_correct
    ) values (
        p_attempt_id, v_user_id, v_question_id, v_theme_id, p_selected_index,
        v_correct_index, v_correct_answer, v_existing_correct
    );

    return jsonb_build_object('is_correct', v_existing_correct, 'correct_index', v_correct_index, 'correct_answer', v_correct_answer);
end;
$$;

revoke all on function public.grade_question_answer(text, integer, uuid) from public, anon;
grant execute on function public.grade_question_answer(text, integer, uuid) to authenticated;

-- Finalise une tentative à partir des réponses déjà vérifiées et stockées.
-- p_expected_total sert uniquement à contrôler le nombre de réponses : il ne détermine aucun score.
create or replace function public.save_quiz_result(
    p_attempt_id uuid,
    p_theme text,
    p_feedback_mode text,
    p_expected_total integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_user_id uuid := auth.uid();
    v_email text;
    v_name text;
    v_count integer;
    v_correct integer;
    v_wrong integer;
    v_skipped integer;
    v_points integer;
    v_score numeric;
    v_progress public.user_progress%rowtype;
    v_result public.quiz_results%rowtype;
begin
    if v_user_id is null then
        raise exception 'Authentication required' using errcode = '42501';
    end if;

    if p_attempt_id is null
       or p_theme is null or p_theme not in ('all', '1', '2', '3', '4', '5', '6')
       or p_feedback_mode is null or p_feedback_mode not in ('exam', 'training')
       or p_expected_total is null or p_expected_total not in (10, 20, 30, 40, 50) then
        raise exception 'Invalid quiz result metadata' using errcode = '22023';
    end if;

    -- Idempotence : une tentative déjà validée ne peut pas être remplacée.
    select * into v_result
      from public.quiz_results r
     where r.id = p_attempt_id;

    if found then
        if v_result.user_id is distinct from v_user_id then
            raise exception 'Quiz attempt belongs to another account' using errcode = '42501';
        end if;
        select * into v_progress from public.user_progress p where p.user_id = v_user_id;
        return jsonb_build_object('result', to_jsonb(v_result), 'progress', to_jsonb(v_progress));
    end if;

    perform 1
      from public.quiz_attempts t
     where t.id = p_attempt_id
       and t.user_id = v_user_id
       and t.finalized_at is null
     for update;
    if not found then
        raise exception 'Quiz attempt is invalid or already finalized' using errcode = '42501';
    end if;

    select count(*)::integer,
           count(*) filter (where a.is_correct)::integer,
           count(*) filter (where a.selected_index is not null and not a.is_correct)::integer,
           count(*) filter (where a.selected_index is null)::integer
      into v_count, v_correct, v_wrong, v_skipped
      from public.quiz_attempt_answers a
     where a.attempt_id = p_attempt_id
       and a.user_id = v_user_id;

    if v_count <> p_expected_total then
        raise exception 'QUIZ_ANSWERS_INCOMPLETE' using errcode = '22023';
    end if;

    if p_theme <> 'all' and exists (
        select 1 from public.quiz_attempt_answers a
         where a.attempt_id = p_attempt_id
           and a.user_id = v_user_id
           and a.theme_id::text <> p_theme
    ) then
        raise exception 'Quiz answers do not match selected theme' using errcode = '22023';
    end if;

    v_points := (v_correct * 4) - v_wrong;
    v_score := round((v_points::numeric * 20) / (p_expected_total * 4), 2);

    select u.email into v_email from auth.users u where u.id = v_user_id;
    select coalesce(
        nullif(trim(p.pseudo), ''),
        nullif(trim(p."Pseudo"), ''),
        nullif(trim(p.name), ''),
        'Candidat'
    ) into v_name
      from public.profiles p
     where p.id = v_user_id;

    if v_email is null then
        raise exception 'Authenticated account email is unavailable';
    end if;

    insert into public.user_progress(user_id)
    values (v_user_id)
    on conflict (user_id) do nothing;

    select * into strict v_progress
      from public.user_progress p
     where p.user_id = v_user_id
     for update;

    if p_expected_total > v_progress.max_unlocked_questions then
        raise exception 'Question level is locked' using errcode = '42501';
    end if;

    insert into public.quiz_results (
        id, user_id, email, name, theme, score,
        correct, wrong, skipped, total, created_at, feedback_mode
    ) values (
        p_attempt_id, v_user_id, v_email, coalesce(v_name, 'Candidat'), p_theme, v_score,
        v_correct, v_wrong, v_skipped, p_expected_total, now(), p_feedback_mode
    )
    returning * into v_result;

    update public.user_progress
       set high_score_10 = case when p_expected_total = 10 then greatest(coalesce(high_score_10, v_points), v_points) else high_score_10 end,
           high_score_20 = case when p_expected_total = 20 then greatest(coalesce(high_score_20, v_points), v_points) else high_score_20 end,
           high_score_30 = case when p_expected_total = 30 then greatest(coalesce(high_score_30, v_points), v_points) else high_score_30 end,
           high_score_40 = case when p_expected_total = 40 then greatest(coalesce(high_score_40, v_points), v_points) else high_score_40 end,
           high_score_50 = case when p_expected_total = 50 then greatest(coalesce(high_score_50, v_points), v_points) else high_score_50 end,
           max_unlocked_questions = greatest(
               max_unlocked_questions,
               case
                   when p_expected_total = 10 and v_points >= 24 then 20
                   when p_expected_total = 20 and v_points >= 52 then 30
                   when p_expected_total = 30 and v_points >= 84 then 40
                   when p_expected_total = 40 and v_points >= 120 then 50
                   else 10
               end
           )
     where user_id = v_user_id
     returning * into strict v_progress;

    update public.quiz_attempts
       set finalized_at = now()
     where id = p_attempt_id
       and user_id = v_user_id
       and finalized_at is null;

    return jsonb_build_object('result', to_jsonb(v_result), 'progress', to_jsonb(v_progress));
end;
$$;

revoke all on function public.save_quiz_result(uuid, text, text, integer) from public, anon;
grant execute on function public.save_quiz_result(uuid, text, text, integer) to authenticated;

-- Lecture/création de la progression par le serveur uniquement.
-- La réconciliation historique ne lit désormais que des résultats protégés.
create or replace function public.get_user_progress()
returns public.user_progress
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_user_id uuid := auth.uid();
    v_progress public.user_progress%rowtype;
begin
    if v_user_id is null then
        raise exception 'Authentication required' using errcode = '42501';
    end if;

    insert into public.user_progress(user_id)
    values (v_user_id)
    on conflict (user_id) do nothing;

    -- Les progressions historiques déjà matérialisées sont conservées.
    -- Aucun recalcul à partir des anciens bilans non vérifiés n'est effectué ici.
    select * into strict v_progress
      from public.user_progress p
     where p.user_id = v_user_id;

    return v_progress;
end;
$$;

revoke all on function public.get_user_progress() from public, anon;
grant execute on function public.get_user_progress() to authenticated;

-- Les candidats gardent la lecture de leur historique. La suppression reste réservée aux administrateurs via la politique dédiée.
drop policy if exists "Users can create own quiz results" on public.quiz_results;
drop policy if exists "Users can insert own results" on public.quiz_results;
drop policy if exists "Users can update own quiz results" on public.quiz_results;
drop policy if exists "Users can delete own quiz results" on public.quiz_results;

revoke all on table public.quiz_results from public, anon;
revoke insert, update on table public.quiz_results from authenticated;
grant select, delete on table public.quiz_results to authenticated;

-- La progression est lisible par son titulaire et par les guides autorisés,
-- mais les champs de progression ne sont plus modifiables depuis le navigateur.
drop policy if exists "Users can create own progress" on public.user_progress;
drop policy if exists "Users can update own progress" on public.user_progress;
drop policy if exists "Créer sa progression" on public.user_progress;
drop policy if exists "Modifier sa progression" on public.user_progress;

revoke all on table public.user_progress from public, anon;
revoke insert, update, delete on table public.user_progress from authenticated;
grant select on table public.user_progress to authenticated;

revoke all on function public.record_user_progress(integer, integer) from public, anon, authenticated;
revoke all on function public.reconcile_user_progress_from_results() from public, anon, authenticated;

alter table public.quiz_results enable row level security;
alter table public.user_progress enable row level security;
notify pgrst, 'reload schema';

commit;
 then q.correct_answer::integer - 1
            when q.correct_answer = q.answer_1 then 0
            when q.correct_answer = q.answer_2 then 1
            when q.correct_answer = q.answer_3 then 2
            when q.correct_answer = q.answer_4 then 3
            else null
        end,
        case
            when q.correct_answer ~ '^[1-4]
      from public.question_bank q
     where q.id::text = p_question_id
       and q.active is true;

    if not found then
        raise exception 'Active question not found' using errcode = 'P0002';
    end if;

    -- Limitation anti-extraction existante : une question par compte sur 24 h.
    insert into public.question_answer_attempts (user_id, question_id, attempted_at)
    values (v_user_id, v_question_id, now())
    on conflict (user_id, question_id) do update
       set attempted_at = excluded.attempted_at
     where public.question_answer_attempts.attempted_at <= now() - interval '24 hours'
    returning question_id into v_claimed_question_id;

    if not found then
        raise exception 'QUESTION_COOLDOWN' using errcode = 'P0001';
    end if;

    v_existing_correct := p_selected_index is not null and p_selected_index = v_correct_index;

    insert into public.quiz_attempt_answers (
        attempt_id, user_id, question_id, theme_id, selected_index, is_correct
    ) values (
        p_attempt_id, v_user_id, v_question_id, v_theme_id, p_selected_index, v_existing_correct
    );

    -- Le client ne reçoit que le booléen, jamais l'index de la bonne réponse.
    return jsonb_build_object('is_correct', v_existing_correct, 'correct_index', v_existing_correct_index, 'correct_answer', v_existing_correct_answer);
end;
$$;

revoke all on function public.grade_question_answer(text, integer, uuid) from public, anon;
grant execute on function public.grade_question_answer(text, integer, uuid) to authenticated;

-- Finalise une tentative à partir des réponses déjà vérifiées et stockées.
-- p_expected_total sert uniquement à contrôler le nombre de réponses : il ne détermine aucun score.
create or replace function public.save_quiz_result(
    p_attempt_id uuid,
    p_theme text,
    p_feedback_mode text,
    p_expected_total integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_user_id uuid := auth.uid();
    v_email text;
    v_name text;
    v_count integer;
    v_correct integer;
    v_wrong integer;
    v_skipped integer;
    v_points integer;
    v_score numeric;
    v_progress public.user_progress%rowtype;
    v_result public.quiz_results%rowtype;
begin
    if v_user_id is null then
        raise exception 'Authentication required' using errcode = '42501';
    end if;

    if p_attempt_id is null
       or p_theme is null or p_theme not in ('all', '1', '2', '3', '4', '5', '6')
       or p_feedback_mode is null or p_feedback_mode not in ('exam', 'training')
       or p_expected_total is null or p_expected_total not in (10, 20, 30, 40, 50) then
        raise exception 'Invalid quiz result metadata' using errcode = '22023';
    end if;

    -- Idempotence : une tentative déjà validée ne peut pas être remplacée.
    select * into v_result
      from public.quiz_results r
     where r.id = p_attempt_id;

    if found then
        if v_result.user_id is distinct from v_user_id then
            raise exception 'Quiz attempt belongs to another account' using errcode = '42501';
        end if;
        select * into v_progress from public.user_progress p where p.user_id = v_user_id;
        return jsonb_build_object('result', to_jsonb(v_result), 'progress', to_jsonb(v_progress));
    end if;

    perform 1
      from public.quiz_attempts t
     where t.id = p_attempt_id
       and t.user_id = v_user_id
       and t.finalized_at is null
     for update;
    if not found then
        raise exception 'Quiz attempt is invalid or already finalized' using errcode = '42501';
    end if;

    select count(*)::integer,
           count(*) filter (where a.is_correct)::integer,
           count(*) filter (where a.selected_index is not null and not a.is_correct)::integer,
           count(*) filter (where a.selected_index is null)::integer
      into v_count, v_correct, v_wrong, v_skipped
      from public.quiz_attempt_answers a
     where a.attempt_id = p_attempt_id
       and a.user_id = v_user_id;

    if v_count <> p_expected_total then
        raise exception 'QUIZ_ANSWERS_INCOMPLETE' using errcode = '22023';
    end if;

    if p_theme <> 'all' and exists (
        select 1 from public.quiz_attempt_answers a
         where a.attempt_id = p_attempt_id
           and a.user_id = v_user_id
           and a.theme_id::text <> p_theme
    ) then
        raise exception 'Quiz answers do not match selected theme' using errcode = '22023';
    end if;

    v_points := (v_correct * 4) - v_wrong;
    v_score := round((v_points::numeric * 20) / (p_expected_total * 4), 2);

    select u.email into v_email from auth.users u where u.id = v_user_id;
    select coalesce(
        nullif(trim(p.pseudo), ''),
        nullif(trim(p."Pseudo"), ''),
        nullif(trim(p.name), ''),
        'Candidat'
    ) into v_name
      from public.profiles p
     where p.id = v_user_id;

    if v_email is null then
        raise exception 'Authenticated account email is unavailable';
    end if;

    insert into public.user_progress(user_id)
    values (v_user_id)
    on conflict (user_id) do nothing;

    select * into strict v_progress
      from public.user_progress p
     where p.user_id = v_user_id
     for update;

    if p_expected_total > v_progress.max_unlocked_questions then
        raise exception 'Question level is locked' using errcode = '42501';
    end if;

    insert into public.quiz_results (
        id, user_id, email, name, theme, score,
        correct, wrong, skipped, total, created_at, feedback_mode
    ) values (
        p_attempt_id, v_user_id, v_email, coalesce(v_name, 'Candidat'), p_theme, v_score,
        v_correct, v_wrong, v_skipped, p_expected_total, now(), p_feedback_mode
    )
    returning * into v_result;

    update public.user_progress
       set high_score_10 = case when p_expected_total = 10 then greatest(coalesce(high_score_10, v_points), v_points) else high_score_10 end,
           high_score_20 = case when p_expected_total = 20 then greatest(coalesce(high_score_20, v_points), v_points) else high_score_20 end,
           high_score_30 = case when p_expected_total = 30 then greatest(coalesce(high_score_30, v_points), v_points) else high_score_30 end,
           high_score_40 = case when p_expected_total = 40 then greatest(coalesce(high_score_40, v_points), v_points) else high_score_40 end,
           high_score_50 = case when p_expected_total = 50 then greatest(coalesce(high_score_50, v_points), v_points) else high_score_50 end,
           max_unlocked_questions = greatest(
               max_unlocked_questions,
               case
                   when p_expected_total = 10 and v_points >= 24 then 20
                   when p_expected_total = 20 and v_points >= 52 then 30
                   when p_expected_total = 30 and v_points >= 84 then 40
                   when p_expected_total = 40 and v_points >= 120 then 50
                   else 10
               end
           )
     where user_id = v_user_id
     returning * into strict v_progress;

    update public.quiz_attempts
       set finalized_at = now()
     where id = p_attempt_id
       and user_id = v_user_id
       and finalized_at is null;

    return jsonb_build_object('result', to_jsonb(v_result), 'progress', to_jsonb(v_progress));
end;
$$;

revoke all on function public.save_quiz_result(uuid, text, text, integer) from public, anon;
grant execute on function public.save_quiz_result(uuid, text, text, integer) to authenticated;

-- Lecture/création de la progression par le serveur uniquement.
-- La réconciliation historique ne lit désormais que des résultats protégés.
create or replace function public.get_user_progress()
returns public.user_progress
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_user_id uuid := auth.uid();
    v_progress public.user_progress%rowtype;
begin
    if v_user_id is null then
        raise exception 'Authentication required' using errcode = '42501';
    end if;

    insert into public.user_progress(user_id)
    values (v_user_id)
    on conflict (user_id) do nothing;

    -- Les progressions historiques déjà matérialisées sont conservées.
    -- Aucun recalcul à partir des anciens bilans non vérifiés n'est effectué ici.
    select * into strict v_progress
      from public.user_progress p
     where p.user_id = v_user_id;

    return v_progress;
end;
$$;

revoke all on function public.get_user_progress() from public, anon;
grant execute on function public.get_user_progress() to authenticated;

-- Les candidats gardent la lecture de leur historique. La suppression reste réservée aux administrateurs via la politique dédiée.
drop policy if exists "Users can create own quiz results" on public.quiz_results;
drop policy if exists "Users can insert own results" on public.quiz_results;
drop policy if exists "Users can update own quiz results" on public.quiz_results;
drop policy if exists "Users can delete own quiz results" on public.quiz_results;

revoke all on table public.quiz_results from public, anon;
revoke insert, update on table public.quiz_results from authenticated;
grant select, delete on table public.quiz_results to authenticated;

-- La progression est lisible par son titulaire et par les guides autorisés,
-- mais les champs de progression ne sont plus modifiables depuis le navigateur.
drop policy if exists "Users can create own progress" on public.user_progress;
drop policy if exists "Users can update own progress" on public.user_progress;
drop policy if exists "Créer sa progression" on public.user_progress;
drop policy if exists "Modifier sa progression" on public.user_progress;

revoke all on table public.user_progress from public, anon;
revoke insert, update, delete on table public.user_progress from authenticated;
grant select on table public.user_progress to authenticated;

revoke all on function public.record_user_progress(integer, integer) from public, anon, authenticated;
revoke all on function public.reconcile_user_progress_from_results() from public, anon, authenticated;

alter table public.quiz_results enable row level security;
alter table public.user_progress enable row level security;
notify pgrst, 'reload schema';

commit;
 then
                case q.correct_answer::integer
                    when 1 then q.answer_1 when 2 then q.answer_2
                    when 3 then q.answer_3 when 4 then q.answer_4
                end
            when q.correct_answer = q.answer_1 then q.answer_1
            when q.correct_answer = q.answer_2 then q.answer_2
            when q.correct_answer = q.answer_3 then q.answer_3
            when q.correct_answer = q.answer_4 then q.answer_4
            else null
        end
      into v_question_id, v_theme_id, v_correct_index, v_correct_answer
      from public.question_bank q
     where q.id::text = p_question_id
       and q.active is true;

    if not found then
        raise exception 'Active question not found' using errcode = 'P0002';
    end if;

    -- Limitation anti-extraction existante : une question par compte sur 24 h.
    insert into public.question_answer_attempts (user_id, question_id, attempted_at)
    values (v_user_id, v_question_id, now())
    on conflict (user_id, question_id) do update
       set attempted_at = excluded.attempted_at
     where public.question_answer_attempts.attempted_at <= now() - interval '24 hours'
    returning question_id into v_claimed_question_id;

    if not found then
        raise exception 'QUESTION_COOLDOWN' using errcode = 'P0001';
    end if;

    v_existing_correct := p_selected_index is not null and p_selected_index = v_correct_index;

    insert into public.quiz_attempt_answers (
        attempt_id, user_id, question_id, theme_id, selected_index, is_correct
    ) values (
        p_attempt_id, v_user_id, v_question_id, v_theme_id, p_selected_index, v_existing_correct
    );

    -- Le client ne reçoit que le booléen, jamais l'index de la bonne réponse.
    return jsonb_build_object('is_correct', v_existing_correct, 'correct_index', v_existing_correct_index, 'correct_answer', v_existing_correct_answer);
end;
$$;

revoke all on function public.grade_question_answer(text, integer, uuid) from public, anon;
grant execute on function public.grade_question_answer(text, integer, uuid) to authenticated;

-- Finalise une tentative à partir des réponses déjà vérifiées et stockées.
-- p_expected_total sert uniquement à contrôler le nombre de réponses : il ne détermine aucun score.
create or replace function public.save_quiz_result(
    p_attempt_id uuid,
    p_theme text,
    p_feedback_mode text,
    p_expected_total integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_user_id uuid := auth.uid();
    v_email text;
    v_name text;
    v_count integer;
    v_correct integer;
    v_wrong integer;
    v_skipped integer;
    v_points integer;
    v_score numeric;
    v_progress public.user_progress%rowtype;
    v_result public.quiz_results%rowtype;
begin
    if v_user_id is null then
        raise exception 'Authentication required' using errcode = '42501';
    end if;

    if p_attempt_id is null
       or p_theme is null or p_theme not in ('all', '1', '2', '3', '4', '5', '6')
       or p_feedback_mode is null or p_feedback_mode not in ('exam', 'training')
       or p_expected_total is null or p_expected_total not in (10, 20, 30, 40, 50) then
        raise exception 'Invalid quiz result metadata' using errcode = '22023';
    end if;

    -- Idempotence : une tentative déjà validée ne peut pas être remplacée.
    select * into v_result
      from public.quiz_results r
     where r.id = p_attempt_id;

    if found then
        if v_result.user_id is distinct from v_user_id then
            raise exception 'Quiz attempt belongs to another account' using errcode = '42501';
        end if;
        select * into v_progress from public.user_progress p where p.user_id = v_user_id;
        return jsonb_build_object('result', to_jsonb(v_result), 'progress', to_jsonb(v_progress));
    end if;

    perform 1
      from public.quiz_attempts t
     where t.id = p_attempt_id
       and t.user_id = v_user_id
       and t.finalized_at is null
     for update;
    if not found then
        raise exception 'Quiz attempt is invalid or already finalized' using errcode = '42501';
    end if;

    select count(*)::integer,
           count(*) filter (where a.is_correct)::integer,
           count(*) filter (where a.selected_index is not null and not a.is_correct)::integer,
           count(*) filter (where a.selected_index is null)::integer
      into v_count, v_correct, v_wrong, v_skipped
      from public.quiz_attempt_answers a
     where a.attempt_id = p_attempt_id
       and a.user_id = v_user_id;

    if v_count <> p_expected_total then
        raise exception 'QUIZ_ANSWERS_INCOMPLETE' using errcode = '22023';
    end if;

    if p_theme <> 'all' and exists (
        select 1 from public.quiz_attempt_answers a
         where a.attempt_id = p_attempt_id
           and a.user_id = v_user_id
           and a.theme_id::text <> p_theme
    ) then
        raise exception 'Quiz answers do not match selected theme' using errcode = '22023';
    end if;

    v_points := (v_correct * 4) - v_wrong;
    v_score := round((v_points::numeric * 20) / (p_expected_total * 4), 2);

    select u.email into v_email from auth.users u where u.id = v_user_id;
    select coalesce(
        nullif(trim(p.pseudo), ''),
        nullif(trim(p."Pseudo"), ''),
        nullif(trim(p.name), ''),
        'Candidat'
    ) into v_name
      from public.profiles p
     where p.id = v_user_id;

    if v_email is null then
        raise exception 'Authenticated account email is unavailable';
    end if;

    insert into public.user_progress(user_id)
    values (v_user_id)
    on conflict (user_id) do nothing;

    select * into strict v_progress
      from public.user_progress p
     where p.user_id = v_user_id
     for update;

    if p_expected_total > v_progress.max_unlocked_questions then
        raise exception 'Question level is locked' using errcode = '42501';
    end if;

    insert into public.quiz_results (
        id, user_id, email, name, theme, score,
        correct, wrong, skipped, total, created_at, feedback_mode
    ) values (
        p_attempt_id, v_user_id, v_email, coalesce(v_name, 'Candidat'), p_theme, v_score,
        v_correct, v_wrong, v_skipped, p_expected_total, now(), p_feedback_mode
    )
    returning * into v_result;

    update public.user_progress
       set high_score_10 = case when p_expected_total = 10 then greatest(coalesce(high_score_10, v_points), v_points) else high_score_10 end,
           high_score_20 = case when p_expected_total = 20 then greatest(coalesce(high_score_20, v_points), v_points) else high_score_20 end,
           high_score_30 = case when p_expected_total = 30 then greatest(coalesce(high_score_30, v_points), v_points) else high_score_30 end,
           high_score_40 = case when p_expected_total = 40 then greatest(coalesce(high_score_40, v_points), v_points) else high_score_40 end,
           high_score_50 = case when p_expected_total = 50 then greatest(coalesce(high_score_50, v_points), v_points) else high_score_50 end,
           max_unlocked_questions = greatest(
               max_unlocked_questions,
               case
                   when p_expected_total = 10 and v_points >= 24 then 20
                   when p_expected_total = 20 and v_points >= 52 then 30
                   when p_expected_total = 30 and v_points >= 84 then 40
                   when p_expected_total = 40 and v_points >= 120 then 50
                   else 10
               end
           )
     where user_id = v_user_id
     returning * into strict v_progress;

    update public.quiz_attempts
       set finalized_at = now()
     where id = p_attempt_id
       and user_id = v_user_id
       and finalized_at is null;

    return jsonb_build_object('result', to_jsonb(v_result), 'progress', to_jsonb(v_progress));
end;
$$;

revoke all on function public.save_quiz_result(uuid, text, text, integer) from public, anon;
grant execute on function public.save_quiz_result(uuid, text, text, integer) to authenticated;

-- Lecture/création de la progression par le serveur uniquement.
-- La réconciliation historique ne lit désormais que des résultats protégés.
create or replace function public.get_user_progress()
returns public.user_progress
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_user_id uuid := auth.uid();
    v_progress public.user_progress%rowtype;
begin
    if v_user_id is null then
        raise exception 'Authentication required' using errcode = '42501';
    end if;

    insert into public.user_progress(user_id)
    values (v_user_id)
    on conflict (user_id) do nothing;

    -- Les progressions historiques déjà matérialisées sont conservées.
    -- Aucun recalcul à partir des anciens bilans non vérifiés n'est effectué ici.
    select * into strict v_progress
      from public.user_progress p
     where p.user_id = v_user_id;

    return v_progress;
end;
$$;

revoke all on function public.get_user_progress() from public, anon;
grant execute on function public.get_user_progress() to authenticated;

-- Les candidats gardent la lecture de leur historique. La suppression reste réservée aux administrateurs via la politique dédiée.
drop policy if exists "Users can create own quiz results" on public.quiz_results;
drop policy if exists "Users can insert own results" on public.quiz_results;
drop policy if exists "Users can update own quiz results" on public.quiz_results;
drop policy if exists "Users can delete own quiz results" on public.quiz_results;

revoke all on table public.quiz_results from public, anon;
revoke insert, update on table public.quiz_results from authenticated;
grant select, delete on table public.quiz_results to authenticated;

-- La progression est lisible par son titulaire et par les guides autorisés,
-- mais les champs de progression ne sont plus modifiables depuis le navigateur.
drop policy if exists "Users can create own progress" on public.user_progress;
drop policy if exists "Users can update own progress" on public.user_progress;
drop policy if exists "Créer sa progression" on public.user_progress;
drop policy if exists "Modifier sa progression" on public.user_progress;

revoke all on table public.user_progress from public, anon;
revoke insert, update, delete on table public.user_progress from authenticated;
grant select on table public.user_progress to authenticated;

revoke all on function public.record_user_progress(integer, integer) from public, anon, authenticated;
revoke all on function public.reconcile_user_progress_from_results() from public, anon, authenticated;

alter table public.quiz_results enable row level security;
alter table public.user_progress enable row level security;
notify pgrst, 'reload schema';

commit;

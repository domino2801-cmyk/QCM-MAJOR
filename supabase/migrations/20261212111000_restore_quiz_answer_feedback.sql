begin;

-- Le corrigé reste absent du chargement initial de la banque.
-- Il n'est renvoyé qu'après l'enregistrement de la réponse du candidat.
alter table public.quiz_attempt_answers
    add column if not exists correct_index integer;
alter table public.quiz_attempt_answers
    add column if not exists correct_answer text;

drop function if exists public.grade_question_answer(text, integer, uuid);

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

    -- Une réponse déposée ne peut pas être changée ; les retries renvoient le même corrigé.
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
        -- Compatibilité avec une tentative créée avant l'ajout des colonnes de corrigé.
        if v_existing_correct_index is null or v_existing_correct_answer is null then
            select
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
              into v_existing_correct_index, v_existing_correct_answer
              from public.question_bank q
             where q.id::text = p_question_id;
            if v_existing_correct_index is null or v_existing_correct_answer is null then
                raise exception 'Question correction is missing or invalid' using errcode = '22023';
            end if;
            update public.quiz_attempt_answers
               set correct_index = v_existing_correct_index,
                   correct_answer = v_existing_correct_answer
             where attempt_id = p_attempt_id and user_id = v_user_id and question_id::text = p_question_id;
        end if;
        return jsonb_build_object(
            'is_correct', v_existing_correct,
            'correct_index', v_existing_correct_index,
            'correct_answer', v_existing_correct_answer
        );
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

    -- Une question par compte sur 24 h : la protection anti-extraction reste active.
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

    return jsonb_build_object(
        'is_correct', v_existing_correct,
        'correct_index', v_correct_index,
        'correct_answer', v_correct_answer
    );
end;
$$;

revoke all on function public.grade_question_answer(text, integer, uuid) from public, anon;
grant execute on function public.grade_question_answer(text, integer, uuid) to authenticated;

alter table public.quiz_attempts enable row level security;
alter table public.quiz_attempt_answers enable row level security;
notify pgrst, 'reload schema';

commit;

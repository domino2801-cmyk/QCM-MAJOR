-- Empêche l'extraction de la clé de réponse par appels répétés à la RPC.
-- Une réponse par candidat et par question sur une fenêtre glissante de 24 heures.
create table if not exists public.question_answer_attempts (
    user_id uuid not null references auth.users(id) on delete cascade,
    question_id bigint not null references public.question_bank(id) on delete cascade,
    attempted_at timestamptz not null default now(),
    primary key (user_id, question_id)
);

alter table public.question_answer_attempts enable row level security;
revoke all on table public.question_answer_attempts from public, anon, authenticated;

drop function if exists public.grade_question_answer(text, integer);

create function public.grade_question_answer(
    p_question_id text,
    p_selected_index integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_user_id uuid := auth.uid();
    v_question_id bigint;
    v_correct_index integer;
    v_claimed_question_id bigint;
begin
    if v_user_id is null then
        raise exception 'Authentication required'
            using errcode = '42501';
    end if;

    if p_question_id is null
       or p_question_id !~ '^[0-9]{1,19}$'
       or (p_selected_index is not null and (p_selected_index < 0 or p_selected_index > 3)) then
        raise exception 'A question and a valid answer index are required'
            using errcode = '22023';
    end if;

    select q.id,
        case
            when q.correct_answer = q.answer_1 then 0
            when q.correct_answer = q.answer_2 then 1
            when q.correct_answer = q.answer_3 then 2
            when q.correct_answer = q.answer_4 then 3
            when q.correct_answer ~ '^[1-4]$' then q.correct_answer::integer - 1
            else 0
        end
    into v_question_id, v_correct_index
    from public.question_bank as q
    where q.id::text = p_question_id
      and q.active is true;

    if not found then
        raise exception 'Active question not found'
            using errcode = 'P0002';
    end if;

    insert into public.question_answer_attempts (user_id, question_id, attempted_at)
    values (v_user_id, v_question_id, now())
    on conflict (user_id, question_id) do update
        set attempted_at = excluded.attempted_at
        where public.question_answer_attempts.attempted_at <= now() - interval '24 hours'
    returning question_id into v_claimed_question_id;

    if not found then
        raise exception 'QUESTION_COOLDOWN'
            using errcode = 'P0001';
    end if;

    -- Seul un booléen est renvoyé : jamais l'index de la bonne option.
    return p_selected_index is not null and p_selected_index = v_correct_index;
end;
$$;

revoke all on function public.grade_question_answer(text, integer) from public, anon;
grant execute on function public.grade_question_answer(text, integer) to authenticated;

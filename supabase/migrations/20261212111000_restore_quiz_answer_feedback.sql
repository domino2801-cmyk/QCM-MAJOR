begin;

-- Nouvelle RPC additive : l'ancienne RPC de notation reste inchangée pour compatibilité.
-- Le corrigé n'est transmis qu'après que l'ancienne RPC a enregistré/vérifié la réponse.
create or replace function public.grade_question_answer_feedback(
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
    v_is_correct boolean;
    v_correct_index integer;
    v_correct_answer text;
begin
    if auth.uid() is null then
        raise exception 'Authentication required' using errcode = '42501';
    end if;

    -- La RPC historique reste l'unique point d'enregistrement et conserve le cooldown 24 h.
    v_is_correct := public.grade_question_answer(p_question_id, p_selected_index, p_attempt_id);

    -- On ne lit la clé qu'après validation/enregistrement de la réponse.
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
      into v_correct_index, v_correct_answer
      from public.question_bank q
     where q.id::text = p_question_id;

    if v_correct_index is null or v_correct_answer is null or btrim(v_correct_answer) = '' then
        raise exception 'Question correction is missing or invalid' using errcode = '22023';
    end if;

    return jsonb_build_object(
        'is_correct', v_is_correct,
        'correct_index', v_correct_index,
        'correct_answer', v_correct_answer
    );
end;
$$;

revoke all on function public.grade_question_answer_feedback(text, integer, uuid) from public, anon;
grant execute on function public.grade_question_answer_feedback(text, integer, uuid) to authenticated;
notify pgrst, 'reload schema';

commit;

begin;

-- Dates d'envoi confirmées, limitées à la dernière période d'activité connue.
-- Le tableau de bord attend ensuite 48 heures après sent_at avant le classement rouge.
create or replace function public.get_admin_current_inactivity_reminder_dates()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
    if auth.uid() is null or not coalesce(
        (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
        or (auth.jwt() -> 'app_metadata' ->> 'bm4_admin') in ('true', '1'), false
    ) then
        raise exception 'Administrator access required' using errcode = '42501';
    end if;

    return coalesce((
        select jsonb_agg(jsonb_build_object(
            'user_id', a.user_id::text,
            'sent_at', m.sent_at,
            'activity_at', m.activity_at
        ) order by m.sent_at desc)
        from public.qcm_candidate_activity a
        join public.qcm_inactivity_emails m
            on m.user_id = a.user_id
           and m.activity_at = a.last_seen_at
        where m.status = 'sent'
          and m.sent_at is not null
    ), '[]'::jsonb);
end;
$$;

revoke all on function public.get_admin_current_inactivity_reminder_dates() from public, anon;
grant execute on function public.get_admin_current_inactivity_reminder_dates() to authenticated;

notify pgrst, 'reload schema';
commit;

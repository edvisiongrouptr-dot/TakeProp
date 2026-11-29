-- Run in a disposable database after applying the analytics migration.
\set ON_ERROR_STOP on
begin;
do $$
begin
  if has_function_privilege('anon','public.analytics_report(date,date,text)','execute')
    or has_function_privilege('authenticated','public.analytics_collect(jsonb,text)','execute')
    or has_table_privilege('authenticated','private.analytics_events','select') then
    raise exception 'Analytics access boundary failed';
  end if;
end;
$$;

insert into public.user_roles(user_id,role)
values ('00000000-0000-0000-0000-000000000001','admin');
insert into public.profiles(id,created_at)
values ('00000000-0000-0000-0000-000000000001','2026-11-01 20:00+00'),
       ('00000000-0000-0000-0000-000000000002','2026-11-01 20:00+00');
insert into public.challenge_plans(id,name)
values ('00000000-0000-0000-0000-000000000010','One step');
insert into public.orders(id,user_id,plan_id,created_at,paid_at,refunded_at,status,amount,currency)
values
('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000010','2026-11-01 20:03+00','2026-11-01 20:05+00','2026-11-02 20:00+00','refunded',150,'USDT'),
('00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000010','2026-11-01 20:04+00',null,null,'pending',75,'USDT');

insert into private.analytics_events(id,visitor,session,account,received_at,kind,page,plan,country,device,source,active_seconds)
select ('00000000-0000-0000-0000-0000000000'||suffix)::uuid,
  '00000000-0000-0000-0000-000000000099','00000000-0000-0000-0000-000000000098',
  '00000000-0000-0000-0000-000000000002', instant::timestamptz,kind,page,plan,'UZ','Mobile','Telegram',seconds
from (values
('11','2026-11-01 18:59+00','page','/',null,0),
('12','2026-11-01 20:00+00','page','/',null,0),
('13','2026-11-01 20:01+00','package','/','one-step',0),
('14','2026-11-01 20:02+00','page','/checkout',null,0),
('15','2026-11-01 20:02:02+00','active','/checkout',null,30),
('16','2026-11-01 20:02:03+00','active','/checkout',null,30)
) as v(suffix,instant,kind,page,plan,seconds);

set local role service_role;
do $$
declare r jsonb;
declare event jsonb := '{"id":"00000000-0000-0000-0000-000000000030","visitor":"00000000-0000-0000-0000-000000000031","session":"00000000-0000-0000-0000-000000000032","kind":"page","page":"/","country":"UZ","device":"Desktop","source":"Direct","active_seconds":0}';
begin
  r := public.analytics_report('2026-11-02','2026-11-02','day');
  if (r->>'visits')::int <> 1 or (r->>'uniqueVisitors')::int <> 1
    or (r->>'pageViews')::int <> 2 or (r->>'averageSeconds')::int <> 30
    or (r->>'registrations')::int <> 1 or (r->>'purchases')::int <> 1
    or (r->>'unpaidOrders')::int <> 1 or (r->>'packageVisitors')::int <> 1
    or (r->>'checkoutVisitors')::int <> 1 or (r->>'convertedVisitors')::int <> 1
    or (r #>> '{packages,0,gross}')::int <> 150
    or (r #>> '{sources,0,purchases}')::int <> 1 then
    raise exception 'Analytics totals failed: %', r;
  end if;
  r := public.analytics_report('2026-11-03','2026-11-03','month');
  if (r->>'purchases')::int <> 0 or (r #>> '{packages,0,refunded}')::int <> 150 then
    raise exception 'Refund period test failed: %', r;
  end if;
  for i in 1..90 loop
    if not public.analytics_collect(event,'test-limit') then raise exception 'Early rate limit'; end if;
  end loop;
  if public.analytics_collect(event,'test-limit') then raise exception 'Rate limit did not apply'; end if;
  if (select count(*) from private.analytics_events where id=(event->>'id')::uuid) <> 1 then
    raise exception 'Deduplication failed';
  end if;
  perform public.analytics_collect(event || '{"account":"00000000-0000-0000-0000-000000000001"}','test-staff');
  perform public.analytics_collect(event,'test-after-staff');
  if exists(select 1 from private.analytics_events where visitor=(event->>'visitor')::uuid) then
    raise exception 'Staff exclusion failed';
  end if;
  if not public.analytics_claim_notification('daily:test') then raise exception 'First claim failed'; end if;
  if public.analytics_claim_notification('daily:test') then raise exception 'Duplicate claim'; end if;
  perform public.analytics_finish_notification('daily:test');
  if public.analytics_claim_notification('daily:test') then raise exception 'Delivered claim repeated'; end if;
end;
$$;
rollback;

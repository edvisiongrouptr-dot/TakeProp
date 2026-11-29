begin;

create table private.analytics_events (
  id uuid primary key,
  visitor uuid not null,
  session uuid not null,
  account uuid,
  received_at timestamptz not null default now(),
  kind text not null check (kind in ('page', 'package', 'active')),
  page text not null,
  plan text,
  country text not null,
  device text not null,
  source text not null,
  utm_source text,
  utm_medium text,
  campaign text,
  active_seconds integer not null check (active_seconds between 0 and 60)
);
alter table private.analytics_events enable row level security;
create index on private.analytics_events (received_at);
create index on private.analytics_events (account, received_at) where account is not null;
create index on private.analytics_events (visitor, received_at);
grant usage on schema private to service_role;
grant select, insert, delete on private.analytics_events to service_role;
revoke all on private.analytics_events from public, anon, authenticated;

create table private.analytics_excluded_accounts (account uuid primary key);
alter table private.analytics_excluded_accounts enable row level security;
revoke all on private.analytics_excluded_accounts from public, anon, authenticated;
grant select on private.analytics_excluded_accounts to service_role;

create table private.analytics_excluded_visitors (
  visitor uuid primary key,
  excluded_at timestamptz not null default now()
);
alter table private.analytics_excluded_visitors enable row level security;
revoke all on private.analytics_excluded_visitors from public, anon, authenticated;
grant select, insert, update, delete on private.analytics_excluded_visitors to service_role;
grant select on public.user_roles, public.orders, public.profiles, public.challenge_plans to service_role;

create function public.analytics_collect(p_event jsonb, p_rate_key text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare e private.analytics_events;
begin
  if not public.internal_consume_rate_limit('analytics', p_rate_key, 90, 60) then
    return false;
  end if;
  e := jsonb_populate_record(null::private.analytics_events, p_event);
  perform pg_advisory_xact_lock(hashtextextended(e.visitor::text, 0));
  if e.account is not null and (
    exists (select 1 from public.user_roles where user_id = e.account and role in ('admin', 'finance'))
    or exists (select 1 from private.analytics_excluded_accounts where account = e.account)
  ) then
    insert into private.analytics_excluded_visitors(visitor) values (e.visitor)
    on conflict (visitor) do update set excluded_at = now();
    delete from private.analytics_events where visitor = e.visitor;
    return true;
  end if;
  if e.kind = 'exclude' or exists (
    select 1 from private.analytics_excluded_visitors where visitor = e.visitor
  ) then
    return true;
  end if;
  insert into private.analytics_events
    (id, visitor, session, account, kind, page, plan, country, device, source, utm_source, utm_medium, campaign, active_seconds)
  values
    (e.id, e.visitor, e.session, e.account, e.kind, e.page, e.plan, e.country, e.device, e.source, e.utm_source, e.utm_medium, e.campaign, e.active_seconds)
  on conflict (id) do nothing;
  return true;
end;
$$;

create function public.analytics_live()
returns bigint language sql stable security invoker set search_path = '' as $$
  select count(distinct visitor) from private.analytics_events e
  where e.received_at >= now()-interval '5 minutes'
    and not exists(select 1 from public.user_roles r where r.user_id=e.account and r.role in ('admin','finance'))
    and not exists(select 1 from private.analytics_excluded_accounts x where x.account=e.account);
$$;

create function public.analytics_report(p_start date, p_end date, p_group text)
returns jsonb language sql stable security invoker set search_path = '' as $$
with bounds as (
  select p_start::timestamp at time zone 'Asia/Tashkent' as lo,
         (p_end + 1)::timestamp at time zone 'Asia/Tashkent' as hi
  where p_end - p_start between 0 and 365 and p_group in ('day','week','month')
), excluded as (
  select user_id as account from public.user_roles where role in ('admin','finance')
  union select account from private.analytics_excluded_accounts
), events as materialized (
  select e.* from private.analytics_events e cross join bounds b
  where e.received_at >= b.lo and e.received_at < b.hi
    and not exists (select 1 from excluded x where x.account = e.account)
), pages as (
  select * from events where kind = 'page'
), visits as (
  select distinct on (session) * from pages order by session, received_at, id
), visitors as (
  select distinct on (visitor) * from pages order by visitor, received_at, id
), checkouts as (
  select visitor, min(received_at) as entered from pages where page = '/checkout' group by visitor
), orders as materialized (
  select o.id, o.user_id, o.plan_id, o.created_at, o.paid_at, o.refunded_at, o.status, o.amount, o.currency
  from public.orders o cross join bounds b
  where (o.created_at >= b.lo and o.created_at < b.hi
      or o.paid_at >= b.lo and o.paid_at < b.hi
      or o.refunded_at >= b.lo and o.refunded_at < b.hi)
    and not exists (select 1 from excluded x where x.account = o.user_id)
), sales as (
  select o.* from orders o cross join bounds b
  where o.paid_at >= b.lo and o.paid_at < b.hi and o.status in ('paid','refunded')
), attribution as (
  select s.id, touch.visitor, touch.source, touch.utm_source, touch.utm_medium, touch.campaign
  from sales s
  cross join lateral (
    select e.visitor, e.session from events e
    join checkouts c on c.visitor = e.visitor and c.entered <= e.received_at
    where e.account = s.user_id and e.page = '/checkout' and e.received_at <= s.paid_at
    order by e.received_at desc, e.id limit 1
  ) linked
  join visits touch on touch.session = linked.session
), activity_buckets as (
  select session, date_bin(interval '30 seconds', received_at, timestamptz '2000-01-01') as bucket,
    max(active_seconds) as seconds from events where kind = 'active' group by 1,2
), durations as (
  select v.session, coalesce(sum(a.seconds),0) as seconds
  from visits v left join activity_buckets a on a.session = v.session
  group by v.session
), buckets as (
  select generate_series(date_trunc(p_group,p_start::timestamp),date_trunc(p_group,p_end::timestamp),
    case p_group when 'week' then interval '1 week' when 'month' then interval '1 month' else interval '1 day' end) as bucket
  from bounds
), trend as (
  select date_trunc(p_group,received_at at time zone 'Asia/Tashkent') as bucket,
    count(distinct session) as visits, count(distinct visitor) as unique_visitors, count(*) as views
  from pages group by 1
), sale_trend as (
  select date_trunc(p_group,paid_at at time zone 'Asia/Tashkent') as bucket, count(*) as purchases
  from sales group by 1
), dimensions as (
  select 'country' as dimension, country as label, count(*) as total from visitors group by country
  union all select 'device', device, count(*) from visitors group by device
  union all select 'page', page, count(*) from pages group by page
  union all select 'package', plan, count(*) from events where kind = 'package' group by plan
), channels as (
  select source, utm_source, utm_medium, campaign, count(*) as visits, 0::bigint as purchases from visits group by 1,2,3,4
  union all
  select source, utm_source, utm_medium, campaign, 0::bigint, count(*) from attribution group by 1,2,3,4
), channel_totals as (
  select source, utm_source, utm_medium, campaign, sum(visits) as visits, sum(purchases) as purchases
  from channels group by 1,2,3,4 order by sum(visits) desc, source limit 100
), revenues as (
  select coalesce(p.name,'Unknown package') as package, s.currency,
         count(*) as purchases, sum(s.amount) as gross, 0::bigint as refunds, 0::numeric as refunded
  from sales s left join public.challenge_plans p on p.id=s.plan_id group by 1,2
  union all
  select coalesce(p.name,'Unknown package'), o.currency, 0::bigint, 0::numeric, count(*), sum(o.amount)
  from orders o cross join bounds b left join public.challenge_plans p on p.id=o.plan_id
  where o.status='refunded' and o.refunded_at >= b.lo and o.refunded_at < b.hi group by 1,2
), packages as (
  select package, currency, sum(purchases) as purchases, sum(gross) as gross,
         sum(refunds) as refunds, sum(refunded) as refunded
  from revenues group by 1,2
)
select jsonb_build_object(
  'trackingSince', (select min(received_at) from private.analytics_events where kind='page'),
  'visits', (select count(*) from visits),
  'uniqueVisitors', (select count(*) from visitors),
  'liveVisitors', public.analytics_live(),
  'pageViews', (select count(*) from pages),
  'averageSeconds', (select coalesce(round(avg(seconds)),0) from durations),
  'packageVisitors', (select count(distinct visitor) from events where kind='package'),
  'checkoutVisitors', (select count(*) from checkouts),
  'convertedVisitors', (select count(distinct visitor) from attribution),
  'registrations', (select count(*) from public.profiles p cross join bounds b where p.created_at >= b.lo and p.created_at < b.hi and not exists(select 1 from excluded x where x.account=p.id)),
  'unpaidOrders', (select count(*) from orders o cross join bounds b where o.created_at >= b.lo and o.created_at < b.hi and o.paid_at is null and o.created_at < now()-interval '24 hours'),
  'purchases', (select count(*) from sales),
  'trend', (select coalesce(jsonb_agg(jsonb_build_object('date',b.bucket::date,'visits',coalesce(t.visits,0),'uniqueVisitors',coalesce(t.unique_visitors,0),'views',coalesce(t.views,0),'purchases',coalesce(s.purchases,0)) order by b.bucket),'[]') from buckets b left join trend t using(bucket) left join sale_trend s using(bucket)),
  'dimensions', (select coalesce(jsonb_agg(to_jsonb(d) order by d.dimension,d.total desc,d.label),'[]') from dimensions d),
  'sources', (select coalesce(jsonb_agg(to_jsonb(c) order by c.visits desc,c.source),'[]') from (
    select source, sum(visits) as visits, sum(purchases) as purchases from channels group by source
  ) c),
  'channels', (select coalesce(jsonb_agg(to_jsonb(c) order by c.visits desc,c.source),'[]') from channel_totals c),
  'packages', (select coalesce(jsonb_agg(to_jsonb(p) order by p.purchases desc,p.package),'[]') from packages p)
);
$$;

revoke all on function public.analytics_collect(jsonb,text), public.analytics_report(date,date,text), public.analytics_live() from public, anon, authenticated;
grant execute on function public.analytics_collect(jsonb,text), public.analytics_report(date,date,text), public.analytics_live() to service_role;

create table private.analytics_notifications (
  key text primary key,
  claimed_at timestamptz not null default now(),
  delivered_at timestamptz
);
alter table private.analytics_notifications enable row level security;
revoke all on private.analytics_notifications from public, anon, authenticated;
grant select, insert, update on private.analytics_notifications to service_role;

create function public.analytics_claim_notification(p_key text)
returns boolean language sql volatile security invoker set search_path = '' as $$
  with claim as (
    insert into private.analytics_notifications (key) values (p_key)
    on conflict (key) do update set claimed_at = now()
    where analytics_notifications.delivered_at is null
      and analytics_notifications.claimed_at < now() - interval '5 minutes'
    returning key
  ) select exists(select 1 from claim);
$$;

create function public.analytics_finish_notification(p_key text)
returns void language sql volatile security invoker set search_path = '' as $$
  update private.analytics_notifications set delivered_at = now() where key = p_key;
$$;

create function public.analytics_pending_sales(p_since timestamptz)
returns table (sale_id uuid, package text, currency text, amount numeric)
language sql stable security invoker set search_path = '' as $$
  select o.id, coalesce(p.name, 'Challenge'), o.currency, o.amount
  from public.orders o left join public.challenge_plans p on p.id = o.plan_id
  where o.status in ('paid','refunded') and o.paid_at >= p_since
    and not exists (select 1 from public.user_roles r where r.user_id=o.user_id and r.role in ('admin','finance'))
    and not exists (select 1 from private.analytics_excluded_accounts x where x.account=o.user_id)
    and not exists (select 1 from private.analytics_notifications n where n.key='sale:' || o.id::text
                    and (n.delivered_at is not null or n.claimed_at >= now()-interval '5 minutes'))
  order by o.paid_at, o.id limit 25;
$$;

create function public.analytics_prune()
returns void language sql volatile security invoker set search_path = '' as $$
  delete from private.analytics_events where received_at < now()-interval '400 days';
  delete from private.analytics_excluded_visitors where excluded_at < now()-interval '400 days';
$$;

revoke all on function public.analytics_claim_notification(text), public.analytics_finish_notification(text),
  public.analytics_pending_sales(timestamptz), public.analytics_prune() from public, anon, authenticated;
grant execute on function public.analytics_claim_notification(text), public.analytics_finish_notification(text),
  public.analytics_pending_sales(timestamptz), public.analytics_prune() to service_role;

commit;

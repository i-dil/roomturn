begin;

create table public.rt_households (
  id uuid primary key default gen_random_uuid(),
  invite uuid not null unique default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 48)
);

create table public.rt_members (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.rt_households(id) on delete cascade,
  user_id uuid not null references auth.users(id),
  name text not null check (char_length(btrim(name)) between 1 and 28),
  turn_order bigint generated always as identity,
  unique (household_id, user_id),
  unique (household_id, id)
);

create table public.rt_chores (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.rt_households(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 64),
  category text not null check (category in ('Kitchen', 'Bathroom', 'Living room', 'Whole home')),
  assignee_id uuid not null,
  cadence integer not null check (cadence in (0, 1, 3, 7, 14, 30)),
  due_on date not null,
  completed_at timestamptz,
  version integer not null default 0,
  created_at timestamptz not null default now(),
  foreign key (household_id, assignee_id) references public.rt_members(household_id, id)
);

create table public.rt_completions (
  id bigint generated always as identity primary key,
  household_id uuid not null references public.rt_households(id) on delete cascade,
  title text not null,
  member_id uuid not null,
  next_member_id uuid,
  created_at timestamptz not null default now(),
  foreign key (household_id, member_id) references public.rt_members(household_id, id),
  foreign key (household_id, next_member_id) references public.rt_members(household_id, id)
);

create index rt_completions_household_recent on public.rt_completions (household_id, id desc);
create index rt_chores_household on public.rt_chores (household_id);

alter table public.rt_households enable row level security;
alter table public.rt_members enable row level security;
alter table public.rt_chores enable row level security;
alter table public.rt_completions enable row level security;
revoke all on public.rt_households, public.rt_members, public.rt_chores, public.rt_completions from public, anon, authenticated;

create function public.rt_create(p_household text, p_name text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  household uuid;
begin
  if me is null then raise exception 'Sign in to create a household.'; end if;
  insert into public.rt_households(name) values (btrim(p_household)) returning id into household;
  insert into public.rt_members(household_id, user_id, name) values (household, me, btrim(p_name));
  return household;
end;
$$;

create function public.rt_join(p_invite uuid, p_name text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  household uuid;
begin
  if me is null then raise exception 'Sign in to join a household.'; end if;
  select h.id into household from public.rt_households h where h.invite = p_invite;
  if household is null then raise exception 'That invite is invalid.'; end if;
  insert into public.rt_members(household_id, user_id, name) values (household, me, btrim(p_name))
    on conflict (household_id, user_id) do nothing;
  return household;
end;
$$;

create function public.rt_board(p_household uuid) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  me uuid;
begin
  select m.id into me from public.rt_members m where m.household_id = p_household and m.user_id = auth.uid();
  if me is null then raise exception 'Join this household to open its board.'; end if;
  return (select jsonb_build_object(
    'name', h.name, 'invite', h.invite, 'me', me,
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name) order by m.turn_order)
      from public.rt_members m where m.household_id = h.id), '[]'::jsonb),
    'chores', coalesce((select jsonb_agg(to_jsonb(c) order by c.due_on, c.created_at)
      from public.rt_chores c where c.household_id = h.id), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(to_jsonb(a) order by a.id desc)
      from (select id, title, member_id, next_member_id, created_at from public.rt_completions
        where household_id = h.id order by id desc limit 30) a), '[]'::jsonb)
  ) from public.rt_households h where h.id = p_household);
end;
$$;

create function public.rt_add_chore(p_household uuid, p_title text, p_category text,
  p_assignee uuid, p_cadence integer, p_due date) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.rt_members m where m.household_id = p_household and m.user_id = auth.uid())
    then raise exception 'Join this household to add a chore.'; end if;
  insert into public.rt_chores(household_id, title, category, assignee_id, cadence, due_on)
    values (p_household, btrim(p_title), p_category, p_assignee, p_cadence, p_due);
end;
$$;

create function public.rt_complete_chore(p_household uuid, p_chore uuid, p_version integer, p_today date) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid;
  chore public.rt_chores%rowtype;
  next_member uuid;
begin
  select m.id into me from public.rt_members m where m.household_id = p_household and m.user_id = auth.uid();
  if me is null then raise exception 'Join this household to complete a chore.'; end if;

  select * into chore from public.rt_chores c where c.id = p_chore and c.household_id = p_household for update;
  if not found or chore.version is distinct from p_version or chore.completed_at is not null
    then raise exception 'This chore changed. Refresh the board and try again.'; end if;

  if chore.cadence > 0 then
    select m.id into next_member from public.rt_members m
      join public.rt_members current_member on current_member.id = chore.assignee_id
      where m.household_id = p_household
      order by (m.turn_order <= current_member.turn_order), m.turn_order limit 1;
    update public.rt_chores set assignee_id = next_member,
      due_on = greatest(chore.due_on, p_today) + chore.cadence, version = version + 1 where id = p_chore;
  else
    update public.rt_chores set completed_at = now(), version = version + 1 where id = p_chore;
  end if;
  insert into public.rt_completions(household_id, title, member_id, next_member_id)
    values (p_household, chore.title, me, next_member);
end;
$$;

revoke all on function public.rt_create(text, text), public.rt_join(uuid, text), public.rt_board(uuid),
  public.rt_add_chore(uuid, text, text, uuid, integer, date), public.rt_complete_chore(uuid, uuid, integer, date)
  from public, anon, authenticated;
grant execute on function public.rt_create(text, text), public.rt_join(uuid, text), public.rt_board(uuid),
  public.rt_add_chore(uuid, text, text, uuid, integer, date), public.rt_complete_chore(uuid, uuid, integer, date)
  to authenticated;

commit;

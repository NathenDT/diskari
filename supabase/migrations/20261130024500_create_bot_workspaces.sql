create table public.bot_workspaces (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision integer not null default 1 check (revision > 0),
  workspace jsonb not null,
  constraint bot_workspace_format check (
    (jsonb_typeof(workspace) = 'object'
      and workspace -> 'version' = '1'::jsonb
      and jsonb_typeof(workspace -> 'bots') = 'array'
      and jsonb_typeof(workspace -> 'activeId') = 'string') is true
  )
);

alter table public.bot_workspaces enable row level security;

revoke all on table public.bot_workspaces from public, anon, authenticated;
grant select, insert, update on table public.bot_workspaces to authenticated;

create policy "Accounts can read their bot workspace"
  on public.bot_workspaces for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Accounts can create their bot workspace"
  on public.bot_workspaces for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Accounts can update their bot workspace"
  on public.bot_workspaces for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create function public.save_bot_workspace(account_id uuid, expected_revision integer, workspace_data jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved_revision integer;
begin
  if account_id is null or account_id is distinct from (select auth.uid()) then
    raise exception 'This workspace belongs to another account.' using errcode = '42501';
  end if;

  if expected_revision = 0 then
    insert into public.bot_workspaces as bot_workspace (user_id, workspace)
    values (account_id, workspace_data)
    on conflict (user_id) do nothing
    returning bot_workspace.revision into saved_revision;
  else
    update public.bot_workspaces as bot_workspace
    set workspace = workspace_data, revision = bot_workspace.revision + 1
    where bot_workspace.user_id = account_id and bot_workspace.revision = expected_revision
    returning bot_workspace.revision into saved_revision;
  end if;

  if saved_revision is null then
    -- Let the same save be retried if the database committed but the response was lost.
    select bot_workspace.revision into saved_revision
    from public.bot_workspaces as bot_workspace
    where bot_workspace.user_id = account_id and bot_workspace.workspace = workspace_data;
  end if;

  if saved_revision is null then
    raise exception 'This workspace was changed in another session.' using errcode = 'PT409';
  end if;

  return saved_revision;
end;
$$;

revoke all on function public.save_bot_workspace(uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.save_bot_workspace(uuid, integer, jsonb) to authenticated;

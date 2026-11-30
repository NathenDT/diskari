create table public.todos (
  id bigint generated always as identity primary key,
  name text not null
);

comment on table public.todos is 'Public sample data for Diskari’s /todos demo.';

alter table public.todos enable row level security;

revoke all on table public.todos from public, anon, authenticated;
grant select on table public.todos to anon, authenticated;

create policy "Visitors can read demo todos"
  on public.todos
  for select
  to anon, authenticated
  using (true);

insert into public.todos (name)
values ('Verify the Supabase connection');

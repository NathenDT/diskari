-- Qualify chat entries so their validation does not shadow the local revision variable.
create or replace function diskari_private.parse_bot(p_bot jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  bot_id text;
  draft jsonb;
  suggested text;
  target jsonb;
  source jsonb;
  messages jsonb;
  revisions jsonb := '[]'::jsonb;
  revision jsonb;
  numbers integer[] := '{}';
  number numeric;
  saved_at numeric;
  revision_target jsonb;
  item jsonb;
  result jsonb;
begin
  if jsonb_typeof(p_bot) is distinct from 'object' then
    raise exception 'The bot is not valid.' using errcode = '22023';
  end if;
  bot_id := p_bot ->> 'id';
  if bot_id is null or bot_id !~ '^[A-Za-z0-9-]{1,80}$' then
    raise exception 'Bot id is not valid.' using errcode = '22023';
  end if;
  draft := p_bot -> 'draft';
  if jsonb_typeof(draft) is distinct from 'object' then
    raise exception 'The draft is not valid.' using errcode = '22023';
  end if;
  suggested := p_bot ->> 'suggestedMarketId';
  if suggested is null or char_length(suggested) not between 1 and 80 then
    raise exception 'The market id is not valid.' using errcode = '22023';
  end if;

  if p_bot -> 'kalshiTarget' is null or jsonb_typeof(p_bot -> 'kalshiTarget') = 'null' then
    target := diskari_private.migrate_target(null, p_bot ->> 'kalshiSeries');
  else
    target := diskari_private.parse_target(p_bot -> 'kalshiTarget');
  end if;

  if p_bot -> 'source' is null or jsonb_typeof(p_bot -> 'source') = 'null' then
    source := null;
  elsif jsonb_typeof(p_bot -> 'source') is distinct from 'object'
    or char_length(coalesce(p_bot -> 'source' ->> 'exampleId', '')) not between 1 and 80
    or char_length(coalesce(p_bot -> 'source' ->> 'creator', '')) not between 1 and 80
    or char_length(coalesce(p_bot -> 'source' ->> 'name', '')) not between 1 and 80 then
    raise exception 'The bot source is not valid.' using errcode = '22023';
  else
    source := jsonb_build_object(
      'exampleId', p_bot -> 'source' ->> 'exampleId',
      'creator', p_bot -> 'source' ->> 'creator',
      'name', p_bot -> 'source' ->> 'name'
    );
  end if;

  if p_bot -> 'messages' is null or jsonb_typeof(p_bot -> 'messages') = 'null' then
    messages := null;
  elsif jsonb_typeof(p_bot -> 'messages') is distinct from 'array'
    or jsonb_array_length(p_bot -> 'messages') > 80
    or exists (
      select 1 from jsonb_array_elements(p_bot -> 'messages') as message(value)
      where jsonb_typeof(message.value) is distinct from 'object'
    ) then
    raise exception 'The chat history is not valid.' using errcode = '22023';
  elsif jsonb_array_length(p_bot -> 'messages') = 0 then
    messages := null;
  else
    messages := p_bot -> 'messages';
  end if;

  if jsonb_typeof(p_bot -> 'revisions') is distinct from 'array' then
    raise exception 'Saved revisions are not valid.' using errcode = '22023';
  end if;
  for revision in select value from jsonb_array_elements(p_bot -> 'revisions')
  loop
    if jsonb_typeof(revision) is distinct from 'object'
      or jsonb_typeof(revision -> 'number') is distinct from 'number'
      or not public.valid_strategy(revision -> 'strategy') then
      raise exception 'A saved revision is not valid.' using errcode = '22023';
    end if;
    number := (revision ->> 'number')::numeric;
    if number <> trunc(number) or number <= 0 or number > 1000000 or number::integer = any(numbers) then
      raise exception 'A saved revision is not valid.' using errcode = '22023';
    end if;
    numbers := numbers || number::integer;
    if revision -> 'savedAt' is null or jsonb_typeof(revision -> 'savedAt') = 'null' then
      saved_at := 0;
    elsif jsonb_typeof(revision -> 'savedAt') is distinct from 'number' then
      raise exception 'A saved revision is not valid.' using errcode = '22023';
    else
      saved_at := (revision ->> 'savedAt')::numeric;
      if saved_at <> trunc(saved_at) or saved_at < 0 or saved_at > 9999999999999 then
        raise exception 'A saved revision is not valid.' using errcode = '22023';
      end if;
    end if;
    revision_target := diskari_private.parse_target(revision -> 'kalshiTarget');
    item := jsonb_build_object('number', number::integer, 'strategy', revision -> 'strategy', 'savedAt', trunc(saved_at)::bigint);
    if revision_target is not null then
      item := item || jsonb_build_object('kalshiTarget', revision_target);
    end if;
    revisions := revisions || jsonb_build_array(item);
  end loop;

  select coalesce(jsonb_agg(saved.item order by (saved.item ->> 'number')::integer), '[]'::jsonb) into revisions
  from jsonb_array_elements(revisions) as saved(item);

  result := jsonb_build_object('id', bot_id, 'draft', draft, 'suggestedMarketId', suggested, 'revisions', revisions);
  if target is not null then
    result := result || jsonb_build_object('kalshiTarget', target);
  end if;
  if messages is not null then
    result := result || jsonb_build_object('messages', messages);
  end if;
  if p_bot -> 'paperPromptPending' = 'true'::jsonb then
    result := result || jsonb_build_object('paperPromptPending', true);
  end if;
  if source is not null then
    result := result || jsonb_build_object('source', source);
  end if;
  return result;
end;
$$;

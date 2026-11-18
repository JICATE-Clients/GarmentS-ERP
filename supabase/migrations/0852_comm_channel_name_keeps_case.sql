-- 0852 — A CHANNEL NAME KEEPS THE CASE IT WAS TYPED IN
--
-- User 2026-11-16 (artifact "Channel name keeps its case", "apply"): "channel
-- name kudukkumbothu caps la kudutha caps la irukkanum, small la kudutha small
-- la irukkanum". 0751 lowercased every name (Slack's rule), so "QC-TEAM" was
-- saved as #qc-team. Now the name is saved as typed:
--
--   * comm_channel_slug()          trims and turns spaces into '-', no lower()
--   * comm_channel_name_problem()  accepts A-Z as well as a-z
--   * chk_comm_conv_channel_name_format   the same rule on the table
--
-- UNCHANGED, AND IT IS WHAT KEEPS THIS SAFE: uq_comm_conv_channel_name (0737)
-- is unique on lower(btrim(name)), so #Sampling and #SAMPLING are still one
-- name and the second create / rename is refused "already exists". Existing
-- channels keep their lowercase names; an owner may rename one to change case.
--
-- Both functions keep their signatures, so 0751 / 0850's create and update
-- RPCs pick the new rule up without being re-created.

create or replace function public.comm_channel_slug(p_name text)
returns text language sql immutable set search_path = '' as $$
  select nullif(regexp_replace(btrim(coalesce(p_name, '')), '\s+', '-', 'g'), '');
$$;
revoke all on function public.comm_channel_slug(text) from public, anon, authenticated;

create or replace function public.comm_channel_name_problem(p_slug text)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_slug is null then 'A channel needs a name.'
    when char_length(p_slug) > 80 then 'Keep the channel name to 80 characters.'
    when p_slug !~ '^[A-Za-z0-9][A-Za-z0-9_-]*$' then
      'Use letters, numbers, - and _ in a channel name, starting with a letter or number.'
  end;
$$;
revoke all on function public.comm_channel_name_problem(text) from public, anon, authenticated;

alter table public.comm_conversations drop constraint if exists chk_comm_conv_channel_name_format;
alter table public.comm_conversations
  add constraint chk_comm_conv_channel_name_format
  check (kind <> 'channel' or name ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$');

-- Self-check: the normaliser keeps case, the validator agrees, and a
-- case-only twin is still the same name to the unique index.
do $$
begin
  if public.comm_channel_slug('  Cutting   Room ') <> 'Cutting-Room'
     or public.comm_channel_slug('QC-TEAM') <> 'QC-TEAM'
     or public.comm_channel_slug('merch team') <> 'merch-team'
     or public.comm_channel_name_problem('Cutting-Room') is not null
     or public.comm_channel_name_problem('#General') is null
     or public.comm_channel_name_problem('-Lead') is null then
    raise exception '0852: comm_channel_slug / comm_channel_name_problem disagree with the rule';
  end if;
  if pg_get_indexdef('public.uq_comm_conv_channel_name'::regclass) not like '%lower(btrim(name))%' then
    raise exception '0852: uq_comm_conv_channel_name is no longer case-folded — case-only twins would be accepted';
  end if;
end $$;

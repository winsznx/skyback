-- The API's tenant queries run as skyback_app, which is subject to row level
-- security. Jobs and public reads run as skyback_worker (BYPASSRLS), which owns
-- the schema.
do $$ begin
  if exists (select from pg_roles where rolname = 'skyback_app') then
    grant usage on schema public to skyback_app;
    grant select, insert, update, delete on all tables in schema public to skyback_app;
    grant usage, select on all sequences in schema public to skyback_app;
    alter default privileges in schema public grant select, insert, update, delete on tables to skyback_app;
    alter default privileges in schema public grant usage, select on sequences to skyback_app;
  end if;
end $$;

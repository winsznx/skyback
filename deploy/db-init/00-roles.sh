#!/bin/sh
# Creates the restricted app role (subject to RLS) and the worker role (BYPASSRLS), which owns the schema.
set -eu
psql -v ON_ERROR_STOP=1 -U skyback_owner -d skyback <<SQL
create role skyback_app login password '${DB_APP_PASSWORD}';
create role skyback_worker login bypassrls password '${DB_WORKER_PASSWORD}';
grant all on schema public to skyback_worker;
alter schema public owner to skyback_worker;
create extension if not exists pgcrypto;
SQL

-- Roles for the Admin area (docs/ONBOARDING-ADMIN.md, docs/ADMIN-BUILD-PLAN.md stage 1).
--   owner: the first account; exactly one. admin: services and people. people_manager: invites, resets, disabling.
--   member: everyone else.
-- Only the server changes roles: a person can't change their own (or anyone's) through the API.
create type app_role as enum ('owner', 'admin', 'people_manager', 'member');

alter table profiles add column role app_role not null default 'member';

-- Exactly one owner at most (the "at least one" side is kept by the server, which never removes the last owner).
create unique index profiles_one_owner on profiles (role) where role = 'owner';

-- The first account becomes the owner, as on a fresh self-hosted install.
update profiles set role = 'owner'
where user_id = (select id from auth.users order by created_at limit 1);

-- Signed-in people and visitors (the API's roles) can't set or change a role; the server (service role) and
-- migrations can.
create function guard_role() returns trigger
language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') and (
    (tg_op = 'INSERT' and new.role <> 'member') or (tg_op = 'UPDATE' and new.role is distinct from old.role)
  ) then
    raise exception 'role_change_not_allowed' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger profiles_guard_role before insert or update on profiles
  for each row execute function guard_role();

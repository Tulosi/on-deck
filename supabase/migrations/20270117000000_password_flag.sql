-- "Choose a new password" (docs/UX-REVIEW-DEC8.md, finding 10 and 11).
-- must_change_password could be cleared by its owner through the API without changing anything. Now:
--   * people can still raise it on themselves (signing in with a password that fails today's rules), but only a real
--     password change clears it: a trigger on auth.users notices the new password and clears it, whoever changed it;
--   * password_problem keeps why, so another device shows the right reason (null = a temporary password from an admin).

alter table profiles add column password_problem text check (char_length(password_problem) <= 300);

-- Signed-in people and visitors can't clear the flag or rewrite the reason once it's set.
create function guard_password_flag() returns trigger
language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') and tg_op = 'UPDATE' and old.must_change_password and (
    not new.must_change_password or new.password_problem is distinct from old.password_problem
  ) then
    raise exception 'password_flag_locked' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger profiles_guard_password_flag before update on profiles
  for each row execute function guard_password_flag();

-- A new password (Change password, the reset link, the temporary-password screen, or an admin) clears the flag.
create function clear_password_flag() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set must_change_password = false, password_problem = null
  where user_id = new.id and must_change_password;
  return new;
end;
$$;

create trigger auth_users_clear_password_flag after update of encrypted_password on auth.users
  for each row when (old.encrypted_password is distinct from new.encrypted_password)
  execute function clear_password_flag();

revoke execute on function clear_password_flag() from public, anon, authenticated;

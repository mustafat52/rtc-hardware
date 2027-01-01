-- =====================================================================
-- RTC Hardware — create the REAL owner + employee logins
-- =====================================================================
-- WHEN TO RUN: once, in Supabase SQL Editor, AFTER
-- supabase/migrations/0001_secure_backend.sql has run successfully and
-- public sign-ups are turned OFF (Authentication -> Sign In / Providers).
--
-- LOGIN IS PASSWORD ONLY: the login screen has one password field, no
-- id/username. The owner password opens the owner side; the employee
-- password opens the employee side. So the two passwords MUST BE
-- DIFFERENT — this script refuses to run if they are identical.
-- Employee side works on the shop computer only, never on a phone.
-- Owner side works on computer and phone.
--
-- BEFORE RUNNING:
--   1. Replace CHANGE_ME_OWNER_PASSWORD below with the owner's real
--      password (minimum 8 characters).
--   2. Replace CHANGE_ME_EMPLOYEE_PASSWORD with the employee's real
--      password (minimum 8 characters, DIFFERENT from the owner's).
--   3. Optionally change the display names 'Shop Owner' / 'Counter Staff'.
--
-- SAFE TO RE-RUN: if a login already exists, this resets its password to
-- the value below, confirms it, removes any ban, and re-links its shop
-- profile. (Internally the accounts are owner@hardware-store.local and
-- employee@hardware-store.local; nobody ever types those.)
-- If you already ran this script with two different passwords, there is
-- nothing to re-run for the password-only login change.
--
-- NEVER commit or share the filled-in version of this file. After
-- running it, delete your filled copy or change both passwords again
-- from inside the app (Users -> reset password).
-- =====================================================================
create extension if not exists pgcrypto;
set search_path = public, extensions, auth;

do $$
declare
  v_owner_password    text := 'CHANGE_ME_OWNER_PASSWORD';
  v_employee_password text := 'CHANGE_ME_EMPLOYEE_PASSWORD';
  v_owner_name        text := 'Shop Owner';
  v_employee_name     text := 'Counter Staff';
  r record;
  v_user_id uuid;
begin
  if v_owner_password like 'CHANGE_ME%' or length(v_owner_password) < 8 then
    raise exception 'Replace CHANGE_ME_OWNER_PASSWORD with a real password (min 8 characters) before running.';
  end if;
  if v_employee_password like 'CHANGE_ME%' or length(v_employee_password) < 8 then
    raise exception 'Replace CHANGE_ME_EMPLOYEE_PASSWORD with a real password (min 8 characters) before running.';
  end if;
  if v_owner_password = v_employee_password then
    raise exception 'Owner and employee passwords must be DIFFERENT. Login is password only (no id), so the password itself decides owner vs employee side. Change one of them and re-run.';
  end if;

  for r in
    select * from (values
      ('owner',    'owner@hardware-store.local',    v_owner_password,    v_owner_name,    'owner'),
      ('employee', 'employee@hardware-store.local', v_employee_password, v_employee_name, 'employee')
    ) as t(username, email, password, display_name, role)
  loop
    select id into v_user_id
    from auth.users
    where lower(email) = r.email and coalesce(is_sso_user, false) = false
    limit 1;

    if v_user_id is null then
      v_user_id := gen_random_uuid();
      insert into auth.users (
        instance_id, id, aud, role, email, encrypted_password,
        email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
        created_at, updated_at,
        confirmation_token, recovery_token, email_change_token_new, email_change
      ) values (
        '00000000-0000-0000-0000-000000000000', v_user_id,
        'authenticated', 'authenticated', r.email,
        crypt(r.password, gen_salt('bf')),
        now(),
        '{"provider":"email","providers":["email"]}'::jsonb,
        jsonb_build_object('username', r.username, 'display_name', r.display_name),
        now(), now(), '', '', '', ''
      );
    else
      update auth.users set
        encrypted_password = crypt(r.password, gen_salt('bf')),
        email_confirmed_at = coalesce(email_confirmed_at, now()),
        banned_until = null,
        deleted_at = null,
        raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
          || '{"provider":"email","providers":["email"]}'::jsonb,
        raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
          || jsonb_build_object('username', r.username, 'display_name', r.display_name),
        updated_at = now()
      where id = v_user_id;
    end if;

    -- Email identity row Supabase Auth expects beside auth.users.
    insert into auth.identities (
      provider_id, user_id, identity_data, provider,
      last_sign_in_at, created_at, updated_at
    ) values (
      v_user_id::text, v_user_id,
      jsonb_build_object(
        'sub', v_user_id::text,
        'email', r.email,
        'email_verified', true,
        'phone_verified', false
      ),
      'email', now(), now(), now()
    )
    on conflict (provider_id, provider) do update set
      user_id = excluded.user_id,
      identity_data = excluded.identity_data,
      updated_at = now();

    if exists (
      select 1 from public.profiles
      where username = r.username and id <> v_user_id
    ) then
      raise exception 'Username % is already linked to a different login. Delete that old profile/user first, then re-run.', r.username;
    end if;

    -- Link the auth login to the shop with its role.
    insert into public.profiles (id, username, display_name, role, active)
    values (v_user_id, r.username, r.display_name, r.role, true)
    on conflict (id) do update set
      username = excluded.username,
      display_name = excluded.display_name,
      role = excluded.role,
      active = true;

    raise notice 'Login ready: % (%)', r.username, r.role;
  end loop;
end $$;

-- Verify: both rows must show, linked and active.
select
  p.username,
  p.display_name,
  p.role,
  p.active,
  u.email,
  (u.email_confirmed_at is not null) as email_confirmed,
  (u.banned_until is null or u.banned_until < now()) as not_banned
from public.profiles p
join auth.users u on u.id = p.id
where p.username in ('owner', 'employee')
order by case p.role when 'owner' then 1 else 2 end;

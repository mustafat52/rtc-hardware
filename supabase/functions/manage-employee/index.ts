// manage-employee — owner-only employee login management.
//
// Deploy: Supabase Dashboard -> Edge Functions -> Deploy new function ->
// name it exactly "manage-employee" and paste this file (see
// supabase/SETUP.md). SUPABASE_URL, SUPABASE_ANON_KEY and
// SUPABASE_SERVICE_ROLE_KEY are provided automatically by Supabase.
// The service-role key never reaches the browser.
//
// Every call must carry the caller's Supabase Auth JWT. We verify the
// caller has an active owner profile before doing anything.

import { createClient } from 'jsr:@supabase/supabase-js@2';

const USERNAME_DOMAIN = 'hardware-store.local';
const BAN_FOREVER = '876000h'; // ~100 years

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function fail(message: string, status = 400): Response {
  return json({ error: message }, status);
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return fail('Method not allowed', 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return fail('Server setup incomplete: function environment is missing.', 500);
  }

  const authHeader = req.headers.get('Authorization') || '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return fail('Please login again.', 401);
  }

  // Identify the caller from their JWT (never trust ids in the body).
  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: callerData, error: callerError } = await callerClient.auth.getUser();
  if (callerError || !callerData?.user) {
    return fail('Your login session expired. Please logout and login again.', 401);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: callerProfile, error: profileError } = await admin
    .from('profiles')
    .select('id, username, role, active')
    .eq('id', callerData.user.id)
    .maybeSingle();
  if (profileError) return fail('Could not verify your login. Try again.', 500);
  if (!callerProfile || !callerProfile.active || callerProfile.role !== 'owner') {
    return fail('Only the shop owner can manage employee logins.', 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail('Invalid request.');
  }
  const action = String(body.action || '');

  if (action === 'create') {
    const name = String(body.name || '').trim();
    const username = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!name) return fail('Enter the employee name.');
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) {
      return fail('Username must be 3-32 characters: small letters, numbers, dot, dash or underscore.');
    }
    if (password.length < 6) return fail('Password must be at least 6 characters.');

    const { data: existing } = await admin
      .from('profiles').select('id').eq('username', username).maybeSingle();
    if (existing) return fail('This username is already taken.');

    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email: `${username}@${USERNAME_DOMAIN}`,
      password,
      email_confirm: true,
      user_metadata: { username, display_name: name },
    });
    if (createError || !created?.user) {
      const msg = createError?.message || '';
      if (/already|registered|exists/i.test(msg)) {
        return fail('This username is already taken.');
      }
      return fail('Could not create the login. Please try again.', 500);
    }

    const { error: insertError } = await admin.from('profiles').insert({
      id: created.user.id,
      username,
      display_name: name,
      role: 'employee',
      active: true,
    });
    if (insertError) {
      // Roll back the auth user so no half-created login remains.
      await admin.auth.admin.deleteUser(created.user.id).catch(() => undefined);
      if (/duplicate|unique/i.test(insertError.message)) {
        return fail('This username is already taken.');
      }
      return fail('Could not create the login. Please try again.', 500);
    }
    return json({ ok: true, userId: created.user.id });
  }

  if (action === 'reset_password' || action === 'set_active') {
    const userId = String(body.userId || '');
    if (!userId) return fail('Employee not found.');
    if (userId === callerData.user.id) {
      return fail(action === 'set_active'
        ? 'You cannot switch off your own login.'
        : 'Use Change My Password for your own login.');
    }
    const { data: target, error: targetError } = await admin
      .from('profiles').select('id, role, active').eq('id', userId).maybeSingle();
    if (targetError) return fail('Could not load the employee. Try again.', 500);
    if (!target) return fail('Employee not found.');
    if (target.role !== 'employee') {
      return fail('Only employee logins can be changed here.');
    }

    if (action === 'reset_password') {
      const password = String(body.password || '');
      if (password.length < 6) return fail('Password must be at least 6 characters.');
      const { error } = await admin.auth.admin.updateUserById(userId, { password });
      if (error) return fail('Could not change the password. Please try again.', 500);
      return json({ ok: true });
    }

    const active = body.active === true;
    // Ban/unban in Auth first (kills new logins + refresh), then flip the
    // profile flag that RLS/RPCs check on every request.
    const { error: banError } = await admin.auth.admin.updateUserById(userId, {
      ban_duration: active ? 'none' : BAN_FOREVER,
    });
    if (banError) return fail('Could not change the login switch. Please try again.', 500);
    const { error: updateError } = await admin
      .from('profiles').update({ active }).eq('id', userId);
    if (updateError) {
      // Best-effort rollback of the ban so Auth and profile stay in sync.
      await admin.auth.admin.updateUserById(userId, {
        ban_duration: active ? BAN_FOREVER : 'none',
      }).catch(() => undefined);
      return fail('Could not change the login switch. Please try again.', 500);
    }
    return json({ ok: true, active });
  }

  return fail('Unknown action.');
});

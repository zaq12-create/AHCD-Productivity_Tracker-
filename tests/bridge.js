// Node side of the browser tests: runs each request from tests/fake_supabase.js as real SQL,
// with the signed-in person's claims and the "authenticated" role, exactly as Supabase would.
const { Pool, types } = require('pg');
types.setTypeParser(1082, (v) => v);   // dates stay YYYY-MM-DD
const ident = (s) => { if(!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error('bad name ' + s); return s; };

function makeBridge(database){
  const pool = new Pool({ host: '127.0.0.1', user: 'tester', password: 'tester', database, max: 4 });
  pool.on('error', () => {});
  const files = new Map();
  async function asUser(uid, fn){
    const c = await pool.connect();
    try{
      await c.query('begin');
      if(uid){ await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: uid, role: 'authenticated' })]); await c.query('set local role authenticated'); }
      else await c.query('set local role anon');
      const r = await fn(c); await c.query('commit'); return r;
    }catch(e){ try{ await c.query('rollback'); }catch(x){} throw e; }
    finally{ c.release(); }
  }
  const asAdmin = async (sql, params) => (await pool.query(sql, params)).rows;
  const err = (e) => ({ data: null, error: { message: e.message, hint: e.hint || null, code: e.code || null } });

  async function handle(b){
    try{
      if(b.kind === 'rpc'){
        const names = Object.keys(b.args || {});
        const sql = 'select public.' + ident(b.fn) + '(' + names.map((n, i) => ident(n) + ' => $' + (i + 1)).join(', ') + ') as r';
        const vals = names.map((n) => { const v = b.args[n]; return (v !== null && typeof v === 'object') ? JSON.stringify(v) : v; });
        const rows = await asUser(b.uid, (c) => c.query(sql, vals));
        const r = rows.rows[0].r;
        return { data: r === '' ? null : r, error: null };
      }
      if(b.kind === 'signin'){
        const rows = await asAdmin('select id, email from auth.users where lower(email) = lower($1) and encrypted_password = extensions.crypt($2, encrypted_password)', [b.email, b.password]);
        if(!rows.length) return { data: null, error: { message: 'Invalid login credentials' } };
        return { data: { user: rows[0] }, error: null };
      }
      if(b.kind === 'password'){
        await asAdmin('update auth.users set encrypted_password = extensions.crypt($2, extensions.gen_salt(\'bf\')) where id = $1', [b.uid, b.password]);
        return { data: {}, error: null };
      }
      if(b.kind === 'upload'){
        await asUser(b.uid, (c) => c.query('insert into storage.objects (bucket_id, name) values ($1, $2)', [b.bucket, b.path]));
        files.set(b.path, b.data); return { data: { path: b.path }, error: null };
      }
      if(b.kind === 'sign'){
        const r = await asUser(b.uid, (c) => c.query('select name from storage.objects where bucket_id = $1 and name = $2', [b.bucket, b.path]));
        if(!r.rows.length) return { data: null, error: { message: 'Object not found' } };
        return { data: { signedUrl: 'data:image/jpeg;base64,' + (files.get(b.path) || '') }, error: null };
      }
      if(b.kind === 'fn' && b.name === 'admin-users'){
        const body = b.body;
        if(body.action === 'create'){
          await asUser(b.uid, (c) => c.query('select public.admin_site($1)', [body.site_id]));   // throws ADMINS_ONLY if not
          const login = String(body.login).trim().toLowerCase(), email = login.includes('@') ? login : login + '@wf.local';
          if((await asAdmin('select 1 from auth.users where lower(email) = $1', [email])).length) return { data: { error: 'LOGIN_TAKEN' }, error: null };
          const [u] = await asAdmin('insert into auth.users (email, encrypted_password) values ($1, extensions.crypt($2, extensions.gen_salt(\'bf\'))) returning id', [email, body.password]);
          await asAdmin('insert into public.profiles (id, full_name, login_id, role) values ($1, $2, $3, $4)', [u.id, body.full_name, login.includes('@') ? email : login, body.role]);
          await asAdmin('insert into public.site_members (site_id, user_id, is_admin) values ($1, $2, $3)', [body.site_id, u.id, !!body.is_admin]);
          for(const l of body.locations || []) await asAdmin('insert into public.user_locations values ($1, $2)', [u.id, l]);
          return { data: { id: u.id, login }, error: null };
        }
        const ok = await asUser(b.uid, (c) => c.query('select public.can_manage_user($1) as ok', [body.user_id]));
        if(!ok.rows[0].ok) return { data: { error: 'ADMINS_ONLY' }, error: null };
        if(body.action === 'reset_password'){ await asAdmin('update auth.users set encrypted_password = extensions.crypt($2, extensions.gen_salt(\'bf\')) where id = $1', [body.user_id, body.password]); return { data: { ok: true }, error: null }; }
        if(body.action === 'set_active'){ await asAdmin('update public.profiles set active = $2 where id = $1', [body.user_id, !!body.active]); return { data: { ok: true }, error: null }; }
      }
      return { data: null, error: { message: 'bridge: unknown request' } };
    }catch(e){ return err(e); }
  }
  return { handle, pool, asAdmin };
}
module.exports = { makeBridge };

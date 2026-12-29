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
        const vals = names.map((n) => { const v = b.args[n]; return (v !== null && typeof v === 'object' && !Array.isArray(v)) ? JSON.stringify(v) : v; });
        const rows = await asUser(b.uid, (c) => c.query(sql, vals));
        const r = rows.rows[0].r;
        return { data: r === '' ? null : r, error: null };
      }
      if(b.kind === 'signin'){
        const rows = await asAdmin('select id, email from auth.users where lower(email) = lower($1) and encrypted_password = extensions.crypt($2, encrypted_password) and (banned_until is null or banned_until < now())', [b.email, b.password]);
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
      if(b.kind === 'remove'){   // like Supabase: only the files both rules let this person see and delete
        const r = await asUser(b.uid, (c) => c.query('delete from storage.objects where bucket_id = $1 and name = any($2) returning name', [b.bucket, b.paths]));
        r.rows.forEach((x) => files.delete(x.name)); return { data: r.rows, error: null };
      }
      if(b.kind === 'sign'){
        const r = await asUser(b.uid, (c) => c.query('select name from storage.objects where bucket_id = $1 and name = $2', [b.bucket, b.path]));
        if(!r.rows.length) return { data: null, error: { message: 'Object not found' } };
        return { data: { signedUrl: 'data:image/jpeg;base64,' + (files.get(b.path) || '') }, error: null };
      }
      return { data: null, error: { message: 'bridge: unknown request' } };
    }catch(e){ return err(e); }
  }
  return { handle, pool, asAdmin };
}
module.exports = { makeBridge };

/* Test stand-in for supabase.js (like the permit system's tests): every call is sent to
   /__db, where tests/bridge.js runs it as real SQL against a real Postgres with the real
   functions and row-level security, signed in as the person using the page. */
(function(){
  const KEY = '__fake_user';
  let me = null; try{ me = JSON.parse(localStorage.getItem(KEY) || 'null'); }catch(e){}
  let listener = null;
  const save = () => { if(me) localStorage.setItem(KEY, JSON.stringify(me)); else localStorage.removeItem(KEY); };
  async function call(body){
    let r;
    try{ r = await fetch('/__db', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(Object.assign({ uid: me && me.id }, body)) }); }
    catch(e){ return { data: null, error: { message: 'TypeError: Failed to fetch' } }; }
    return r.json();
  }
  const b64 = (blob) => new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
  window.supabase = { createClient(){
    return {
      rpc: (fn, args) => call({ kind: 'rpc', fn, args: args || {} }),
      functions: { invoke: (name, o) => call({ kind: 'fn', name, body: (o && o.body) || {} }) },
      storage: { from: (bucket) => ({
        upload: async (path, blob) => call({ kind: 'upload', bucket, path, data: await b64(blob) }),
        remove: (paths) => call({ kind: 'remove', bucket, paths }),
        createSignedUrl: (path) => call({ kind: 'sign', bucket, path })
      }) },
      auth: {
        async getSession(){ return { data: { session: me ? { user: me } : null }, error: null }; },
        onAuthStateChange(cb){ listener = cb; return { data: { subscription: { unsubscribe(){} } } }; },
        async signInWithPassword({ email, password }){
          const r = await call({ kind: 'signin', email, password });
          if(r.error) return { data: null, error: r.error };
          me = r.data.user; save(); return { data: { session: { user: me } }, error: null };
        },
        async signOut(){ me = null; save(); if(listener) listener('SIGNED_OUT', null); return { error: null }; },
        async updateUser({ password }){ const r = await call({ kind: 'password', password }); return r.error ? { data: null, error: r.error } : { data: {}, error: null }; }
      }
    };
  } };
})();

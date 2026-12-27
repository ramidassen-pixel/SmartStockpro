// Checks the purge-files Edge Function with a pretend database and Storage: no network, no real files.
//   node tests/purge-files.mjs     (Node 22.18 or newer: it reads the TypeScript file directly)
import assert from 'node:assert/strict';

let handler, background, store, listed, stuck, calls;
globalThis.Deno = { env: { get: k => ({ SUPABASE_URL: 'https://db', SUPABASE_SERVICE_ROLE_KEY: 'key' })[k] }, serve: f => { handler = f; } };
globalThis.EdgeRuntime = { waitUntil: p => { background = p; } };
console.log = () => {}; console.error = () => {};
const say = process.stdout.write.bind(process.stdout);

globalThis.fetch = async (url, { method, body, headers }) => {
  const b = JSON.parse(body);
  calls.push(method + ' ' + url);
  assert.equal(headers.Authorization, 'Bearer key');
  if (url === 'https://db/rest/v1/rpc/purge_files_claim') {
    if (b.p_secret !== 'good') return Response.json(null);
    listed = listed.filter(f => store.has(f));
    return Response.json(listed.slice(0, 100).map(f => ({ bucket: f.split(':')[0], name: f.split(':')[1] })));
  }
  assert.equal(method, 'DELETE');
  const bucket = url.replace('https://db/storage/v1/object/', '');
  if (stuck === bucket) return new Response('no', { status: 500 });
  return Response.json(b.prefixes.filter(n => store.delete(bucket + ':' + n)).map(name => ({ name })));
};
await import('../supabase/functions/purge-files/index.ts');

async function call(files, { secret = 'good', method = 'POST', broken } = {}) {
  store = new Set([...files, 'receipts:OTHER/keep.jpg']); listed = [...files]; stuck = broken; calls = []; background = null;
  const r = await handler(new Request('https://fn', { method, headers: secret ? { 'x-purge-secret': secret } : {} }));
  await background;
  return r.status;
}
const many = Array.from({ length: 250 }, (_, i) => 'receipts:B1/' + i + '.jpg');
const deletes = () => calls.filter(c => c.startsWith('DELETE')).length;

const tests = {
  'removes every listed file, in batches, and no other': async () => {
    assert.equal(await call([...many, 'backups:B1/x.json']), 202);
    assert.deepEqual([...store], ['receipts:OTHER/keep.jpg']);
  },
  'does nothing without the right secret': async () => {
    assert.equal(await call(many, { secret: 'bad' }), 401); assert.equal(deletes(), 0);
    assert.equal(await call(many, { secret: '' }), 401); assert.equal(calls.length, 0);
    assert.equal(await call(many, { method: 'GET' }), 405); assert.equal(calls.length, 0);
  },
  'nothing listed: nothing deleted': async () => { assert.equal(await call([]), 202); assert.equal(deletes(), 0); },
  'Storage refuses: stops and leaves the files listed': async () => {
    await call(many, { broken: 'receipts' });
    assert.equal(deletes(), 1); assert.equal(listed.length, 250);
  },
};
for (const [name, run] of Object.entries(tests)) { await run(); say('ok  ' + name + '\n'); }

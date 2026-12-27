// purge-files — removes the stored files of deleted businesses (receipt photos, cloud backups).
//
//   POST → called by the database at the end of purge_expired_deletions(), after the deletion
//          is saved. Needs the x-purge-secret header, checked by purge_files_claim(), which
//          also decides which files may go: the caller can't name any.
//
// Files must go through the Storage API; deleting rows of storage.objects would leave the
// photos themselves behind. What can't be removed stays on the list for the next night.
//
// Deploy with JWT verification OFF: the database has no user token to send.

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_ROLE_KEY = Deno.env.get('SERVICE_ROLE_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const MAX_ROUNDS = 50;   // of 100 files

type File = { bucket: string; name: string };

const api = (method: string, path: string, body: unknown) =>
  fetch(SUPABASE_URL + path, { method, body: JSON.stringify(body), headers: {
    apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' } });

// The files to remove next, or null when the secret is wrong
async function claim(secret: string): Promise<File[] | null> {
  const r = await api('POST', '/rest/v1/rpc/purge_files_claim', { p_secret: secret });
  if (!r.ok) throw new Error('purge_files_claim ' + r.status + ' ' + (await r.text()).slice(0, 200));
  return await r.json();
}

export async function run(secret: string, first: File[]): Promise<number> {
  let files: File[] | null = first, removed = 0;
  for (let i = 0; i < MAX_ROUNDS && files && files.length; i++) {
    let now = 0;
    for (const bucket of new Set(files.map((f) => f.bucket))) {
      const names = files.filter((f) => f.bucket === bucket).map((f) => f.name);
      const r = await api('DELETE', '/storage/v1/object/' + encodeURIComponent(bucket), { prefixes: names });
      if (r.ok) now += (await r.json() as unknown[]).length;
      else console.error('Storage refused', bucket, r.status, (await r.text()).slice(0, 200));
    }
    removed += now;
    if (!now) break;   // nothing moved: leave the rest for the next night
    files = await claim(secret);
  }
  console.log('purge_files removed', removed);
  return removed;
}

Deno.serve(async (req: Request) => {
  const reply = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  if (req.method !== 'POST') return reply({ error: 'POST only' }, 405);
  const secret = req.headers.get('x-purge-secret') || '';
  if (!secret) return reply({ error: 'Not allowed' }, 401);
  let files: File[] | null;
  try { files = await claim(secret); } catch (e) { console.error(String(e)); return reply({ error: 'Try again later' }, 500); }
  if (!files) return reply({ error: 'Not allowed' }, 401);
  // Answer now and work on: the database only waits 5 seconds
  // deno-lint-ignore no-explicit-any
  (globalThis as any).EdgeRuntime.waitUntil(run(secret, files).catch((e) => console.error(String(e))));
  return reply({ ok: true }, 202);
});

import { handleWatch, runAll } from './watch';

export interface Env {
  readonly CG_API_KEY: string;
  readonly WATCH: KVNamespace;
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (request.method === 'GET' && pathname === '/api/health')
      return Response.json({ ok: true });
    const watch = await handleWatch(request, env);
    if (watch) return watch;
    return Response.json({ error: 'not found' }, { status: 404 });
  },
  scheduled(_controller, env, ctx) {
    ctx.waitUntil(runAll(env));
  },
} satisfies ExportedHandler<Env>;

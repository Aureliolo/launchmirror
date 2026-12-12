import { handleActivity } from './activity';
import { handleWatch, runAll } from './watch';
import { handleMirror } from './mirror';
import { handleCohort } from './cohort';

export interface Env {
  readonly CG_API_KEY: string;
  readonly WATCH: KVNamespace;
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (request.method === 'GET' && pathname === '/api/health')
      return Response.json({ ok: true });
    if (request.method === 'GET' && pathname === '/api/activity')
      return handleActivity(env);
    const watch = await handleWatch(request, env);
    if (watch) return watch;
    if (request.method === 'GET' && pathname === '/api/mirror')
      return handleMirror(request, env);
    if (request.method === 'GET' && pathname === '/api/cohort')
      return handleCohort(request, env);
    return Response.json({ error: 'not found' }, { status: 404 });
  },
  scheduled(_controller, env, ctx) {
    ctx.waitUntil(runAll(env));
  },
} satisfies ExportedHandler<Env>;

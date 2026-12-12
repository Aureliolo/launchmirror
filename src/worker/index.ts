import { handleActivity } from './activity';
import { handleWatch, runAll, storedActivity } from './watch';
import { handleChart, handleMirror } from './mirror';
import { handleHolderTrend, handleTrades } from './panels';
import { handleCohort } from './cohort';
import { handleCompare } from './compare';
import { handleLaunches } from './launches';
import { handleSearch } from './search';
import { MISSING_KEY_MESSAGE } from './missing-key';
import { handleReword, type TextModel } from './reword';

export interface Env {
  readonly CG_API_KEY: string;
  readonly WATCH: KVNamespace;
  readonly AI: TextModel;
}

const NEEDS_KEY = [
  '/api/mirror',
  '/api/chart',
  '/api/trades',
  '/api/holders-trend',
  '/api/cohort',
  '/api/compare',
  '/api/launches',
  '/api/search',
  '/api/watch',
];

const hasKey = (env: { CG_API_KEY?: string }) =>
  (env.CG_API_KEY ?? '').trim() !== '';

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (NEEDS_KEY.some((p) => pathname.startsWith(p)) && !hasKey(env))
      return Response.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    if (request.method === 'GET' && pathname === '/api/health')
      return Response.json({ ok: true });
    if (request.method === 'GET' && pathname === '/api/activity')
      return handleActivity(env, await storedActivity(env));
    const watch = await handleWatch(request, env);
    if (watch) return watch;
    if (request.method === 'GET' && pathname === '/api/mirror')
      return handleMirror(request, env);
    if (request.method === 'GET' && pathname === '/api/chart')
      return handleChart(request, env);
    if (request.method === 'GET' && pathname === '/api/trades')
      return handleTrades(request, env);
    if (request.method === 'GET' && pathname === '/api/holders-trend')
      return handleHolderTrend(request, env);
    if (request.method === 'GET' && pathname === '/api/cohort')
      return handleCohort(request, env);
    if (request.method === 'GET' && pathname === '/api/compare')
      return handleCompare(request, env);
    if (request.method === 'GET' && pathname === '/api/launches')
      return handleLaunches(env);
    if (request.method === 'GET' && pathname === '/api/search')
      return handleSearch(request, env);
    if (request.method === 'POST' && pathname === '/api/reword')
      return handleReword(request, env);
    return Response.json({ error: 'not found' }, { status: 404 });
  },
  scheduled(_controller, env, ctx) {
    ctx.waitUntil(runAll(env));
  },
} satisfies ExportedHandler<Env>;

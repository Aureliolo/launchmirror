import {
  mergeActivity,
  withStored,
  type ActivityRow,
} from '../shared/activity';
import type { Env } from './index';

// One small key holds the rolling log, since KV list calls have a tiny free quota.
const ACTIVITY_KEY = 'activity';

type ActivityEnv = Pick<Env, 'WATCH'>;

const read = async (env: ActivityEnv): Promise<ActivityRow[]> =>
  (await env.WATCH.get<ActivityRow[]>(ACTIVITY_KEY, 'json')) ?? [];

export async function recordActivity(
  env: ActivityEnv,
  fresh: readonly ActivityRow[],
): Promise<void> {
  if (fresh.length === 0) return;
  await env.WATCH.put(
    ACTIVITY_KEY,
    JSON.stringify(mergeActivity(await read(env), fresh)),
  );
}

export async function handleActivity(
  env: ActivityEnv,
  stored: readonly ActivityRow[] = [],
): Promise<Response> {
  return Response.json({ rows: withStored(await read(env), stored) });
}

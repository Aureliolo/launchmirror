export interface Env {
  readonly CG_API_KEY: string;
  readonly WATCH: KVNamespace;
}

export default {
  fetch(request) {
    const { pathname } = new URL(request.url);
    if (request.method === 'GET' && pathname === '/api/health')
      return Response.json({ ok: true });
    return Response.json({ error: 'not found' }, { status: 404 });
  },
  scheduled() {
    // The daily watch run lands here.
  },
} satisfies ExportedHandler<Env>;

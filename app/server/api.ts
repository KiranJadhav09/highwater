// One handler for every place it runs: Node, Docker, Kubernetes and Vercel.
import { cached, fetchReport, type Report } from "./outlook.ts";

const json = (body: unknown, status = 200, cache = "no-store") =>
  Response.json(body, { status, headers: { "cache-control": cache, "x-content-type-options": "nosniff" } });

export function makeApi(report: () => Promise<Report>) {
  return async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    if (request.method !== "GET") return json({ error: "Only GET is supported." }, 405);
    if (pathname === "/api/health") return json({ ok: true });
    if (pathname !== "/api/outlook") return json({ error: "Not found." }, 404);
    try {
      const body = await report();
      return json(body, 200, body.stale ? "no-store" : "public, max-age=300, s-maxage=900");
    } catch {
      return json({ error: "The river or weather service is not answering. Try again in a minute." }, 503);
    }
  };
}

export const api = makeApi(cached(fetchReport));

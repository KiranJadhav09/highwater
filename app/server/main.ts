// A small web server for Docker and Kubernetes: the API plus the built website.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { api } from "./api.ts";

const DIST = fileURLToPath(new URL("../dist", import.meta.url));
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
};

export const server = createServer(async (request, reply) => {
  try {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/api/")) {
      const answer = await api(new Request(url, { method: request.method ?? "GET" }));
      reply.writeHead(answer.status, Object.fromEntries(answer.headers)).end(await answer.text());
      return;
    }
    const file = normalize(join(DIST, url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname)));
    const type = TYPES[extname(file)];
    if (!file.startsWith(DIST + sep) || !type) throw new Error("not found");
    const body = await readFile(file);
    const cache = url.pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
    reply.writeHead(200, { "content-type": type, "cache-control": cache, "x-content-type-options": "nosniff" }).end(body);
  } catch {
    reply.writeHead(404, { "content-type": "text/plain" }).end("Not found");
  }
});

const port = Number(process.env.PORT ?? 8080);
server.listen(port, () => console.log(`Highwater is on port ${port}`));

// Kubernetes sends SIGTERM before it removes a copy: finish open requests, then stop.
process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
  server.closeIdleConnections();
});

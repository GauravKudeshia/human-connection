import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { spawn } from "node:child_process";

const root = resolve("docs");
const server = createServer(async (request, response) => {
  try {
    const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    const file = resolve(root, "." + path, path.endsWith("/") ? "index.html" : "");
    if (!file.startsWith(root + sep)) throw Error("Outside fixture");
    const content = await readFile(file);
    response.writeHead(200, { "Content-Type": file.endsWith(".html") ? "text/html; charset=utf-8" : "application/octet-stream", "Cache-Control": "no-store" });
    response.end(content);
  } catch { response.writeHead(404); response.end(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}/`;
try {
  for (const script of ["verify-public-demo.mjs", "verify-beta-entry.mjs", "verify-staff-queues.mjs"]) {
    await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["scripts/" + script], { stdio: "inherit", env: { ...process.env, TEST_BASE_URL: origin } });
      let forced;
      const timeout = setTimeout(() => { child.kill("SIGTERM"); forced = setTimeout(() => child.kill("SIGKILL"), 5000); }, 180000);
      child.on("error", error => { clearTimeout(timeout); clearTimeout(forced); reject(error); });
      child.on("exit", (code, signal) => {
        clearTimeout(timeout);
        clearTimeout(forced);
        if (code === 0) resolve();
        else reject(Error(`${script} failed (${signal || code}).`));
      });
    });
  }
} finally {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}

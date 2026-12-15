import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const directory = await mkdtemp(join(tmpdir(), "stay-a-sec-workspace-ui-"));
const bundle = join(directory, "fixture.cjs");
let render;
let renderCustomer;
let previewRobots;
try {
  await build({
    stdin: {
      contents: `
        import React from "react";
        import { renderToStaticMarkup } from "react-dom/server";
        import { HostWorkspace } from "./app/beta/beta-panels.jsx";
        import { CustomerChoice } from "./app/beta/beta-app.jsx";
        import { metadata as beta } from "./app/beta/page.jsx";
        import { metadata as host } from "./app/become-a-host/page.jsx";
        export const previewRobots = [beta.robots, host.robots];
        export function render(me, snapshots) {
          const reads = [];
          const markup = renderToStaticMarkup(<HostWorkspace
            me={me} revision={0} api={{ reads, snapshots }} />);
          return { reads, markup };
        }
        export function renderCustomer(languages, format = "video") {
          return renderToStaticMarkup(<CustomerChoice
            api={{ reads: [], snapshots: { languages } }}
            me={{ eligible: true, walletSimulation: true }}
            preferences={{ experience: "hear", duration: 15, format, language: "en" }}
            revision={0} />);
        }
      `,
      loader: "jsx",
      resolveDir: root,
    },
    bundle: true,
    format: "cjs",
    platform: "node",
    loader: { ".css": "empty" },
    outfile: bundle,
    plugins: [{
      name: "observe-workspace-resource-reads",
      setup(builder) {
        builder.onResolve({ filter: /^\.\/beta-resource$/ }, () => ({
          path: "host-workspace-test",
          namespace: "fixture",
        }));
        builder.onLoad({ filter: /^host-workspace-test$/, namespace: "fixture" }, () => ({
          contents: `
            export function useResource(api, resource) {
              if (resource) api.reads.push(resource);
              return api.snapshots[resource] || { data: null, error: "", loading: false };
            }
          `,
        }));
      },
    }],
  });
  ({ render, renderCustomer, previewRobots } = (await import(pathToFileURL(bundle).href)).default);
} finally {
  await rm(directory, { recursive: true });
}

test("new host applicants only read their application and draft and can retry if the draft fails", () => {
  const result = render({ id: "applicant", roles: [] }, {
    "host-draft": { error: "The service is temporarily unavailable." },
  });
  assert.deepEqual(result.reads, ["application", "host-draft"]);
  assert.match(result.markup, /role="alert">Could not load your application/);
  assert.match(result.markup, />Retry application lookup<\/button>/);
  assert.doesNotMatch(result.markup, /Your hosting application/);
});

test("submitted applicants can see introduction errors without polling earnings or an inactive draft", () => {
  const result = render({ id: "applicant", roles: [] }, {
    application: { data: { status: "PENDING", display_name: "Applicant" } },
    "my-intros": { error: "The service is temporarily unavailable." },
  });
  assert.deepEqual(result.reads, ["application", "my-intros", "my-photos"]);
  assert.match(result.markup, /role="alert">Could not refresh introduction status/);
  assert.match(result.markup, />Submit introduction<\/button>/);
});

test("approved hosts still read bookings, earnings and introduction status", () => {
  const result = render({ id: "host", roles: ["host"], hostAvailable: true }, {
    application: { data: { status: "APPROVED", display_name: "Host" } },
  });
  for (const resource of ["bookings", "host-earnings", "my-intros"])
    assert.ok(result.reads.includes(resource), `${resource} stays active`);
  assert.ok(!result.reads.includes("host-draft"));
  assert.match(result.markup, /Accept immediate requests/);
});

test("empty language supply offers the other format and supplies no booking language", () => {
  const video = renderCustomer({ data: [] });
  assert.match(video, /role="status">No approved hosts list a language for this video experience/);
  assert.match(video, />Try audio<\/button>/);
  assert.match(video, /<select disabled="" aria-describedby="beta-language-status">/);
  assert.doesNotMatch(video, /<option value="en"/);
  assert.match(renderCustomer({ data: [] }, "audio"), />Try video<\/button>/);
});

test("loading, failed lookup and an offline language have distinct recovery states", () => {
  const loading = renderCustomer({ loading: true });
  assert.match(loading, /role="status">Checking which languages hosts offer/);
  assert.doesNotMatch(loading, />Try audio<\/button>/);
  const error = renderCustomer({ error: "Could not load languages." });
  assert.match(error, /role="status">Could not load languages/);
  assert.doesNotMatch(error, />Try audio<\/button>/);
  const offline = renderCustomer({ data: [{ tag: "en", label: "English", availableNow: false }] });
  assert.match(offline, /role="status">Hosts who speak this language are unavailable right now/);
  assert.match(offline, /<option value="en" selected="">English/);
  assert.doesNotMatch(offline, />Try audio<\/button>/);
});

test("controlled customer and host previews declare noindex", () => {
  assert.deepEqual(previewRobots, [
    { index: false, follow: false },
    { index: false, follow: false },
  ]);
});

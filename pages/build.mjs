import { build } from "esbuild";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { hosts, experiences, money } from "../lib/catalog.mjs";
import { priceFor } from "../lib/demo-policy.mjs";
import { WALLET_PRICE_POLICY } from "../lib/marketplace/pricing.mjs";
const root = new URL("../", import.meta.url);
const file = (p) => new URL(p, root);
const portraits = Object.fromEntries(
  await Promise.all(
    hosts.map(async (h) => [
      h.id,
      "data:image/jpeg;base64," +
        (await readFile(file(`public/hosts/${h.id}.jpg`))).toString("base64"),
    ]),
  ),
);
const moments = Object.fromEntries(
  await Promise.all(
    [...experiences.map((experience) => experience.id), "cards"].map(
      async (id) => [
        id,
        "data:image/webp;base64," +
          (await readFile(file(`public/moments/${id}.webp`))).toString(
            "base64",
          ),
      ],
    ),
  ),
);
const { outputFiles } = await build({
  absWorkingDir: fileURLToPath(root),
  entryPoints: ["pages/entry.mjs"],
  bundle: true,
  minify: true,
  write: false,
  format: "iife",
  target: "es2022",
  jsx: "automatic",
  define: {
    "process.env.NODE_ENV": '"production"',
    __HC_PORTRAITS__: JSON.stringify(portraits),
    __HC_MOMENTS__: JSON.stringify(moments),
  },
  legalComments: "eof",
});
let css = await readFile(file("app/globals.css"), "utf8");
const favicon =
  "data:image/svg+xml," +
  encodeURIComponent(await readFile(file("public/favicon.svg"), "utf8"));
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="Choose a story, try a game, or talk through your day. Explore the free Stay a Sec demo with fictional hosts and simulated checkout."><title>Stay a Sec — Interactive Demo</title><link rel="canonical" href="https://gauravkudeshia.github.io/human-connection/"><meta name="theme-color" content="#e76c4b"><meta property="og:type" content="website"><meta property="og:title" content="Stay a Sec — Interactive Demo"><meta property="og:description" content="Choose a story, try a game, or talk through your day in the free Stay a Sec demo with fictional hosts and simulated checkout."><meta property="og:url" content="https://gauravkudeshia.github.io/human-connection/"><meta name="twitter:card" content="summary"><link rel="icon" href="${favicon}"><style>${css}</style></head><body><div id="root"></div><noscript>Enable JavaScript to try Stay a Sec.</noscript><script>${outputFiles[0].text.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
await mkdir(file("docs/"), { recursive: true });
await writeFile(file("docs/index.html"), html);
await writeFile(file("docs/.nojekyll"), "");
console.log(
  `Created GitHub Pages demo (${Math.round(Buffer.byteLength(html) / 1024)} KiB).`,
);

const policies = [
  ["terms", "Terms of Service", "TERMS-OF-SERVICE-DRAFT.md"],
  ["privacy", "Privacy Policy", "PRIVACY-POLICY-DRAFT.md"],
  ["refunds", "Refund and Cancellation Policy", "REFUND-POLICY-DRAFT.md"],
  ["safety", "Community and Safety Standards", "COMMUNITY-SAFETY-DRAFT.md"],
  ["hosts", "Host Participation Terms", "HOST-PARTICIPATION-DRAFT.md"],
];
const policyLinks = new Map(
  policies.map(([slug, , source]) => [source, `${slug}.html`]),
);
function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}
function inlineMarkdown(value) {
  const token = /\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|`([^`]+)`/g;
  const output = [];
  let cursor = 0;
  for (const match of value.matchAll(token)) {
    output.push(escapeHtml(value.slice(cursor, match.index)));
    const [, label, href, bold, code] = match;
    if (label !== undefined) {
      const target = policyLinks.get(href.split("/").at(-1));
      if (target) output.push(`<a href="${escapeHtml(target)}">${escapeHtml(label)}</a>`);
      else if (/^https:\/\//.test(href))
        output.push(`<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`);
      else output.push(escapeHtml(label));
    } else if (bold !== undefined) output.push(`<strong>${escapeHtml(bold)}</strong>`);
    else if (code !== undefined) output.push(`<code>${escapeHtml(code)}</code>`);
    cursor = match.index + match[0].length;
  }
  output.push(escapeHtml(value.slice(cursor)));
  return output.join("");
}
function renderMarkdown(markdown) {
  const lines = markdown.replace(/\r/g, "").split("\n");
  const output = [];
  let paragraph = [];
  let listType = null;
  function flushParagraph() {
    if (paragraph.length) {
      const metadata = paragraph.every((line) => /^\*\*[^*]+:\*\*/.test(line));
      output.push(metadata
        ? `<p class="policy-meta">${paragraph.map(inlineMarkdown).join("<br>")}</p>`
        : `<p>${inlineMarkdown(paragraph.join(" "))}</p>`);
      paragraph = [];
    }
  }
  function closeList() {
    if (listType) {
      output.push(`</${listType}>`);
      listType = null;
    }
  }
  for (const line of lines) {
    const heading = /^(#{1,4})\s+(.+)$/.exec(line);
    const bullet = /^\s*[-*]\s+(.+)$/.exec(line);
    const number = /^\s*\d+\.\s+(.+)$/.exec(line);
    if (!line.trim()) {
      flushParagraph();
      closeList();
    } else if (heading) {
      flushParagraph();
      closeList();
      const level = heading[1].length;
      output.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`);
    } else if (/^>\s?/.test(line)) {
      flushParagraph();
      closeList();
      output.push(`<aside class="draft-notice">${inlineMarkdown(line.replace(/^>\s?/, ""))}</aside>`);
    } else if (bullet || number) {
      flushParagraph();
      const type = bullet ? "ul" : "ol";
      const item = bullet ? bullet[1] : number[1];
      if (listType !== type) {
        closeList();
        output.push(`<${type}>`);
        listType = type;
      }
      output.push(`<li>${inlineMarkdown(item)}</li>`);
    } else if (/^---+$/.test(line.trim())) {
      flushParagraph();
      closeList();
      output.push("<hr>");
    } else {
      closeList();
      paragraph.push(line.trim());
    }
  }
  flushParagraph();
  closeList();
  return output.join("\n");
}
async function buildPolicyPages() {
  const output = new URL("policies/", file("docs/"));
  await mkdir(output, { recursive: true });
  const css = `
    @import url("https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=DM+Serif+Display&display=swap");
    :root{color-scheme:light;--ink:#303b32;--muted:#63685f;--bg:#fbf8f2;--paper:#fffdf8;--line:#dddcd1;--green:#40543b;--coral:#a94d38;--serif:"DM Serif Display",Georgia,serif;--sans:"DM Sans",Arial,sans-serif}
    *{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.7 var(--sans);-webkit-font-smoothing:antialiased}
    a{color:#40543b;text-underline-offset:3px}a:focus-visible{outline:3px solid #9b3d26;outline-offset:3px}
    header,main,footer{width:min(920px,calc(100% - 32px));margin:auto}header{padding:26px 0;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap}
    .brand{font-weight:700;text-decoration:none;letter-spacing:-.3px;display:inline-flex;align-items:center;gap:9px;font-size:18px}.brand img{border-radius:8px}.nav{display:flex;gap:10px 16px;flex-wrap:wrap;font-size:14px}
    main{padding:34px 0 52px}.card{background:var(--paper);border:1px solid var(--line);border-radius:16px;padding:clamp(20px,5vw,46px)}
    h1,h2,h3,h4{font-family:var(--serif);font-weight:400;line-height:1.2}h1{font-size:clamp(34px,6vw,48px);margin:0 0 22px}h2{font-size:30px;margin:38px 0 12px}h3{font-size:24px;margin:30px 0 10px}h4{font-size:20px;margin:24px 0 8px}
    p{margin:0 0 18px;color:#4b5148}ul,ol{padding-left:26px;margin:0 0 22px}li{margin:0 0 8px;color:#4b5148}hr{border:0;border-top:1px solid var(--line);margin:32px 0}
    .policy-meta{line-height:2;overflow-wrap:anywhere}
    .draft-notice{background:#f5ead7;border-left:4px solid var(--coral);padding:16px 18px;border-radius:8px;margin:0 0 26px;color:#583e2e;font-weight:600}
    .policy-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:14px;margin-top:24px}.policy-link{display:block;padding:20px;border:1px solid var(--line);border-radius:12px;background:var(--paper);text-decoration:none;font-weight:600}.policy-link:hover{border-color:#7e8b70;background:#f1f2e9}
    footer{border-top:1px solid var(--line);padding:20px 0 36px;color:var(--muted);font-size:14px;display:flex;gap:12px 22px;flex-wrap:wrap}footer a{overflow-wrap:anywhere}
  `;
  function page(title, content, prefix = "../") {
    const links = `<a href="${prefix}index.html">Demo</a><a href="${prefix}pricing.html">Pricing preview</a><a href="${prefix}policies/index.html">All policy drafts</a>${policies.map(([slug, label]) => `<a href="${prefix}policies/${slug}.html">${escapeHtml(label)}</a>`).join("")}`;
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="description" content="Stay a Sec policy and pricing preview for review; not an active paid offer."><title>${escapeHtml(title)} · Stay a Sec</title><link rel="icon" href="${favicon}"><style>${css}</style></head><body><header><a class="brand" href="${prefix}index.html"><img src="${favicon}" width="28" height="28" alt="">Stay a Sec</a><nav class="nav" aria-label="Policy navigation">${links}</nav></header><main><article class="card">${content}</article></main><footer><span>A product of InsightBridge Ventures LLC</span><a href="mailto:admin@insightbridge.app">admin@insightbridge.app</a><a href="tel:+12342829936">234-282-9936</a><span>6545 Market Ave. North, STE 100, Canton, OH 44721, USA</span></footer></body></html>`;
  }
  const indexContent = `<h1>Policy previews</h1><aside class="draft-notice"><strong>Drafts — not effective.</strong> These policy previews are provided for product review only. They are not final legal terms and should not be relied on for a live service.</aside><p>The public demo uses fictional hosts and simulated activity. It does not accept payment or provide real calls.</p><nav class="policy-list" aria-label="Policy drafts">${policies.map(([slug, title]) => `<a class="policy-link" href="${slug}.html">${escapeHtml(title)}</a>`).join("")}</nav>`;
  await writeFile(new URL("index.html", output), page("Policy previews", indexContent));
  const pricingContent = `<h1>Pricing preview</h1><aside class="draft-notice"><strong>No live checkout.</strong> This page shows the proposed pricing model for review. The public demo is free, uses fictional hosts, and never charges a card. A paid service is not available here.</aside><h2>Public demo</h2><p>Free. No account or payment card is needed to explore simulated conversations, checkout, receipts, and refunds.</p><p>The public booking demo uses fictional fixed totals of <strong>${money(priceFor(15))} for 15 minutes</strong> and <strong>${money(priceFor(30))} for 30 minutes</strong>. These sample amounts demonstrate the booking flow; they are not the proposed live rates below. The metered wallet is a separate staging simulator.</p><h2>Proposed live conversations</h2><p>If a paid service is approved and launched, the proposed starter rate is <strong>${money(WALLET_PRICE_POLICY.starterRateCents)} per verified connected minute</strong> in USD. Established hosts are proposed at <strong>${money(WALLET_PRICE_POLICY.establishedRateCents)} per minute</strong>; approved elite hosts may set their own displayed rate. Each host’s rate would be shown before booking. At the starter rate, a 15-minute window would cost up to <strong>${money(WALLET_PRICE_POLICY.starterRateCents * 15)}</strong>; a 30-minute window would cost up to <strong>${money(WALLET_PRICE_POLICY.starterRateCents * 30)}</strong>, before any applicable taxes or optional tip. The final price and tax would be shown before a purchase. Waiting or disconnected time would not be billable under the proposed metered model.</p><h2>Proposed wallet</h2><p>The staging simulator offers $5, $10, $20, or a custom $5–$200 test deposit. These are simulated funds, not real stored value. Automatic refill is off. Real wallet funding depends on payment-provider approval and final customer disclosures.</p><h2>Refunds</h2><p>The <a href="./policies/refunds.html">draft refund policy</a> describes the intended seven-calendar-day satisfaction guarantee, including a confirmed session-linked tip. It is not yet an effective policy for live charges.</p><p>Questions? <a href="mailto:admin@insightbridge.app">Contact admin@insightbridge.app</a>.</p>`;
  await writeFile(file("docs/pricing.html"), page("Pricing preview", pricingContent, "./"));
  for (const [slug, title, source] of policies) {
    const markdown = await readFile(file(`docs/legal-drafts/${source}`), "utf8");
    const body = renderMarkdown(markdown);
    await writeFile(new URL(`${slug}.html`, output), page(title, body));
  }
  console.log(`Created a pricing preview and ${policies.length} policy preview pages (draft status preserved).`);
}
await buildPolicyPages();

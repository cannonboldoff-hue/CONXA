// The Terms and Privacy Policy users accept are hashed snapshots in the backend
// (backend/app/legal/). They must say exactly what the website says.
//   npm run test:legal              check
//   npm run test:legal -- --write   render new snapshots after bumping CURRENT_LEGAL_VERSION

import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const legalDir = new URL("../../backend/app/legal/", import.meta.url);

// publicDocs.ts imports through the "@/" alias, which plain node cannot resolve.
const tmp = new URL("./.publicDocs.tmp.ts", import.meta.url);
writeFileSync(
  tmp,
  readFileSync(new URL("../src/content/publicDocs.ts", import.meta.url), "utf8").replace(
    "'@/lib/contact'",
    "'../src/lib/contact.ts'",
  ),
);
let getPublicDoc;
try {
  ({ getPublicDoc } = await import(tmp.href));
} finally {
  rmSync(tmp);
}

function renderBlock(block) {
  if (block.type === "paragraphs") return block.items.join("\n\n");
  if (block.type === "bullets") return block.items.map((i) => `- ${i}`).join("\n");
  if (block.type === "numbered") return block.items.map((i, n) => `${n + 1}. ${i}`).join("\n");
  if (block.type === "callout") return `> **${block.title}**\n>\n> ${block.body}`;
  if (block.type === "table") {
    const row = (cells) => `| ${cells.join(" | ")} |`;
    return [row(block.columns), row(block.columns.map(() => "---")), ...block.rows.map(row)].join("\n");
  }
  throw new Error(`snapshot renderer does not handle ${block.type} blocks`);
}

function render(doc, version) {
  const parts = [
    `# ${doc.title}`,
    `Version: ${doc.slug}-${version}\nLast updated: ${doc.lastUpdated}`,
    doc.description,
    `## Summary\n\n${doc.summary.map((s) => `- ${s}`).join("\n")}`,
  ];
  for (const section of doc.sections) {
    parts.push(`## ${section.title}`);
    if (section.intro) parts.push(section.intro);
    parts.push(...section.blocks.map(renderBlock));
  }
  return `${parts.join("\n\n")}\n`;
}

const version = /CURRENT_LEGAL_VERSION = "([^"]+)"/.exec(
  readFileSync(new URL("__init__.py", legalDir), "utf8"),
)[1];

for (const slug of ["terms", "privacy"]) {
  const file = new URL(`${slug}-${version}.md`, legalDir);
  const expected = render(getPublicDoc(slug), version);
  if (process.argv.includes("--write")) writeFileSync(file, expected);

  test(`${slug} snapshot ${version} matches the website text`, () => {
    assert.ok(existsSync(file), `missing ${slug}-${version}.md`);
    assert.equal(readFileSync(file, "utf8").replaceAll("\r\n", "\n"), expected);
  });
}

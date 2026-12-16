
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const configPath = fileURLToPath(
  new URL("../cloudflare.config.ts", import.meta.url),
);

const allowedPhases = new Set([
  "before",
  "rookie",
  "prelim",
  "prelim_counting",
  "final",
  "final_counting",
  "after",
]);

const errors = [];

function requireVariable(name) {
  const value = process.env[name]?.trim();

  if (!value) {
    errors.push(`${name} is missing or empty`);
  }

  return value;
}

const phase = requireVariable("EVENT_PHASE");

if (phase && !allowedPhases.has(phase)) {
  errors.push("EVENT_PHASE has an unsupported value");
}

requireVariable("SPREADSHEET_ID_VIDEOS");
requireVariable("SPREADSHEET_ID_VOTEFORM");

const config = readFileSync(configPath, "utf8");

const kvBinding = config.match(
  /VINEXT_KV_CACHE\s*:\s*bindings\.kv\s*\(\s*\{([\s\S]*?)\}\s*\)/,
);

const namespaceId = kvBinding?.[1].match(
  /\bid\s*:\s*["']([a-fA-F0-9]{32})["']/,
)?.[1];

if (!namespaceId) {
  errors.push(
    "VINEXT_KV_CACHE must declare an explicit 32-character namespace ID",
  );
}

if (errors.length > 0) {
  console.error("Deployment configuration check failed:");

  for (const error of errors) {
    console.error(`- ${error}`);
  }

  process.exitCode = 1;
} else {
  console.log("Deployment configuration check passed.");
  console.log(`EVENT_PHASE: ${phase}`);
  console.log("Spreadsheet IDs: configured");
  console.log("KV namespace ID: explicitly configured");
}

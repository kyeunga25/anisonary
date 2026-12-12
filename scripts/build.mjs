import { spawnSync } from "node:child_process";
import { buildInputDigest, recordVerifiedBuild } from "./build-state.mjs";
import { generateSecurityHeaders } from "./generate-security-headers.mjs";
import { generateServiceWorker } from "./generate-service-worker.mjs";

function runNode(script, args = [], nodeOptions = []) {
  const result = spawnSync(process.execPath, [...nodeOptions, script, ...args], { stdio: "inherit" });
  if (result.error || result.status !== 0) throw new Error(`Build step failed: ${script}`);
}

try {
  const inputs = await buildInputDigest();
  const astro = "node_modules/astro/bin/astro.mjs";
  // Keep the catalogue check below the 8 GB Workers build limit, with room for native memory.
  runNode(astro, ["check"], ["--max-old-space-size=6144"]);
  runNode(astro, ["build"]);
  const policy = await generateSecurityHeaders("dist");
  console.log(`Generated CSP for ${policy.htmlFiles} HTML files.`);
  await generateServiceWorker("dist");
  runNode("scripts/check-public-boundary.mjs", ["dist"]);
  await recordVerifiedBuild(inputs);
  console.log("Verified production build recorded for E2E reuse.");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

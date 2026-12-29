import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { posix as path } from "node:path";

// Check the actual catalogue literals in bounded groups. Astro then checks
// the rest of the project against the declarations from this run.
const seeds = "src/data/curated-seeds";
const output = ".astro/catalogue";
const config = ".astro/check.json";
const maxBytes = 48 * 1024 * 1024;
const paths = { "@/*": ["../src/*"] };
const excluded = ["../dist"];
const groups = [];
mkdirSync(output, { recursive: true });

for (const year of readdirSync(seeds).sort()) {
  if (!/^\d{4}$/.test(year)) continue;
  const folder = path.join(seeds, year);
  const files = readdirSync(folder, { recursive: true })
    .filter((file) => file.endsWith(".ts"))
    .map((file) => path.join(folder, file.replaceAll("\\", "/"))).sort();
  if (!files.length) throw new Error("Empty catalogue year: " + year);
  const bytes = files.reduce((sum, file) => sum + statSync(file).size, 0);
  if (!groups.length || groups.at(-1).bytes + bytes > maxBytes) groups.push({ bytes: 0, files: [] });
  groups.at(-1).bytes += bytes;
  groups.at(-1).files.push(...files);
  excluded.push("../" + folder + "/**/*.ts");
  for (const file of files) {
    // A deleted source must never resolve to a declaration left by an older build.
    const name = path.relative("src", file).slice(0, -3);
    paths["@/" + name] = ["./catalogue/" + name + ".d.ts"];
  }
}
if (!groups.length) throw new Error("No catalogue files found.");

function check(project, script, args) {
  writeFileSync(config, JSON.stringify({ extends: "../tsconfig.json", ...project }));
  const result = spawnSync(process.execPath, ["--max-old-space-size=6144", script, ...args, config], {
    stdio: "inherit"
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

for (const { files } of groups) {
  console.log(`Checking ${files.length} catalogue sources (${files[0].split("/")[3]}–${files.at(-1).split("/")[3]}).`);
  check({
    include: [],
    files: files.map((file) => "../" + file),
    compilerOptions: {
      rootDir: "../src",
      outDir: "./catalogue",
      noEmit: false,
      noEmitOnError: true,
      declaration: true,
      emitDeclarationOnly: true
    }
  }, "node_modules/typescript/bin/tsc", ["--project"]);
}

check({ exclude: excluded, compilerOptions: { paths } }, "node_modules/astro/bin/astro.mjs", ["check", "--tsconfig"]);

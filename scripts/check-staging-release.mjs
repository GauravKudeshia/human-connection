import { readFile, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { validateStagingRelease } from "../lib/staging-release.mjs";

const [configPath, secretsPath, ...extra] = process.argv.slice(2);
if (!configPath || !secretsPath || extra.length) {
  console.error("Usage: node scripts/check-staging-release.mjs <candidate.json> <secret-names.json>");
  process.exitCode = 1;
} else {
  try {
    const config = JSON.parse(await readFile(configPath, "utf8"));
    const inventory = JSON.parse(await readFile(secretsPath, "utf8"));
    if (!Array.isArray(inventory) || inventory.some(item => typeof item !== "string" && (typeof item?.name !== "string" || Object.hasOwn(item, "value")))) throw Error("Invalid secret-name inventory");
    const result = validateStagingRelease(config, { secretNames: inventory.map(item => typeof item === "string" ? item : item.name) });
    for (const [field, type] of [[config.main, "file"], [config.assets?.directory, "directory"]]) {
      let exists = false;
      try { const entry = await stat(resolve(dirname(configPath), field)); exists = type === "file" ? entry.isFile() : entry.isDirectory(); } catch { /* Missing artifact is a failed check. */ }
      if (!exists) result.failures.push({ code: "MISSING_ARTIFACT", message: `The configured ${type} build artifact is missing.` });
    }
    result.ok = result.failures.length === 0;
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } catch {
    console.error("Could not validate the release inputs. Supply a strict JSON candidate and a secret-name inventory containing no secret values.");
    process.exitCode = 1;
  }
}

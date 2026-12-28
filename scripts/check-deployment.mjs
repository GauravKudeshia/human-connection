import { checkDeployment } from "../lib/deployment-smoke.mjs";
const [origin, release, option, ...extra] = process.argv.slice(2);
if (!origin || !release || extra.length || (option && option !== "--auth-start")) {
  console.error("Usage: node scripts/check-deployment.mjs <application-origin> <expected-release> [--auth-start]");
  process.exitCode = 1;
} else {
  try {
    const result = await checkDeployment({ origin, release, authStart: option === "--auth-start" });
    console.log(JSON.stringify(result, null, 2));
    if (!result.passed) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

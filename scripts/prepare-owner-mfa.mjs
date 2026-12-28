// Run offline with the ignored private staging candidate and an empty,
// operator-only temporary directory. Never print secret material.
import { readFile, writeFile, stat, mkdir } from "node:fs/promises";
import { resolve,join } from "node:path";
import { ownerMaterial } from "./owner-mfa-material.mjs";

const [file,temporary,ticketDirectory,...extra]=process.argv.slice(2);
if(!file || !temporary || !ticketDirectory || extra.length)
  throw Error("Supply a private candidate, a private temporary directory and a new ticket directory.");
const config=JSON.parse(await readFile(file,"utf8"));
const vars=config.vars;
if(config.name!=="human-connection-staging" || vars.MARKETPLACE_MODE!=="staging" ||
   vars.MARKETPLACE_STAFF_MFA!=="totp" || vars.MARKETPLACE_BETA_ACCESS!=="invite" ||
   vars.DAILY_ALLOW_TEST_ROOMS!=="false" || vars.MARKETPLACE_WALLET_SIMULATION!=="true" ||
   !vars.MARKETPLACE_BETA_OWNER_EMAIL || new URL(vars.MARKETPLACE_APP_ORIGIN).protocol!=="https:")
  throw Error("Expected an isolated owner MFA staging release.");
const temp=await stat(temporary);
if(!temp.isDirectory() || (temp.mode & 0o077) || resolve(temporary)===resolve(ticketDirectory))
  throw Error("Use a separate private temporary directory.");
await mkdir(ticketDirectory,{mode:0o700});
const {binding,code,until}=ownerMaterial(vars.MARKETPLACE_BETA_OWNER_EMAIL,vars.MARKETPLACE_APP_ORIGIN);
const writePrivate=(path,text)=>writeFile(path,text,{flag:"wx",mode:0o600});
await writePrivate(join(temporary,"binding.json"), JSON.stringify({MARKETPLACE_OWNER_MFA:binding}));
await writePrivate(join(ticketDirectory,"Stay-a-Sec-setup.txt"),[
  "Stay a Sec · Private administrator setup","",
  "Use this code only after signing in with your verified email and password at",
  vars.MARKETPLACE_APP_ORIGIN+"/admin/login","",code,"",
  "Expires "+new Date(until).toUTCString()+".",
  "Keep this file private. Do not paste it into chat or share screenshots.",
  "After pairing your phone, save the six recovery codes separately and delete this file.",""
].join("\n"));
console.log("Created private setup material. Ticket expires "+new Date(until).toUTCString()+".");

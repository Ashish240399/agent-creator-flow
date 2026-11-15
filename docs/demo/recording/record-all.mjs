// Records every chapter for the final videos. Chapter 1 creates a fresh account on camera (so the activity log and
// lists hold only what the tour does); the rest continue as that account. Pass chapter slugs to record only those.
import fs from "node:fs";
import { runCh1 } from "./ch1.mjs";
import { runCh2 } from "./ch2.mjs";
import { runCh3 } from "./ch3.mjs";
import { runCh4 } from "./ch4.mjs";
import { runCh5 } from "./ch5.mjs";
import { runCh6 } from "./ch6.mjs";

const only = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const email = process.argv.find((arg) => arg.startsWith("--email="))?.slice(8);
const want = (slug) => !only.length || only.includes(slug);

if (want("1-build")) {
  if (!email) throw new Error("Pass --email=<new account email> to record chapter 1 with a sign-up");
  const password = `${Math.random().toString(36).slice(2, 10)}A1!${Math.random().toString(36).slice(2, 8)}`;
  fs.writeFileSync(new URL("./.final-account", import.meta.url), `${email}\n${password}\n`);
  await runCh1({ record: true, signup: { name: "Priya Sharma", email, password } });
}
if (want("2-organise")) await runCh2({ record: true });
if (want("3-deploy")) await runCh3({ record: true });
if (want("4-knowledge")) await runCh4({ record: true });
if (want("5-monitor")) await runCh5({ record: true });
if (want("6-team")) await runCh6({ record: true });

import { readFileSync } from "node:fs";
import { verifyFixtures } from "./fixture-policy.mjs";
try {
  verifyFixtures(
    JSON.parse(readFileSync(process.argv[2], "utf8").replace(/^\uFEFF/, ""))
      .printers,
  );
} catch (error) {
  console.log(error.message);
  process.exitCode = 1;
}

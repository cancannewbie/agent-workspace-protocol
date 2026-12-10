import { readFileSync } from "node:fs";

const [header, ...rows] = readFileSync(process.argv[2], "utf8").trim().split(/\r?\n/);
if (header !== "item,amount" || rows.length === 0) {
  throw new Error("Expected item,amount header and at least one expense");
}

let total = 0n;
for (const row of rows) {
  const expense = /^[^,]+,(\d+)\.(\d{2})$/.exec(row);
  if (!expense) {
    throw new Error("Invalid expense row");
  }
  const [, major, minor] = expense;
  total += BigInt(major) * 100n + BigInt(minor);
}

console.log(`${total / 100n}.${String(total % 100n).padStart(2, "0")}`);

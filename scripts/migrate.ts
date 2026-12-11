import { loadEnvFiles } from "./load-env";

async function main() {
  loadEnvFiles();
  const { ensureDatabase } = await import("../src/lib/seed");
  const { get } = await import("../src/lib/db");

  await ensureDatabase();

  const [lists, labels, fields, users, cards] = await Promise.all([
    get<{ n: number | bigint }>("select count(*) as n from lists"),
    get<{ n: number | bigint }>("select count(*) as n from labels"),
    get<{ n: number | bigint }>("select count(*) as n from custom_fields"),
    get<{ n: number | bigint }>("select count(*) as n from users"),
    get<{ n: number | bigint }>("select count(*) as n from cards"),
  ]);
  const [fullAccess, marketing] = await Promise.all([
    get<{ n: number | bigint }>("select count(*) as n from users where role = 'admin'"),
    get<{ n: number | bigint }>("select count(*) as n from users where role = 'marketing'"),
  ]);

  console.log("Migration finished. Cards were deleted only from the six retired lists.");
  console.log("Retired names: Measure Stacked Frame, Past Due - PRIORITY, Reed Projects, New List, Text Messages, Estimates/Quotes.");
  console.log("New Work Orders is renamed to Verified Orders when that list is still stored under the old name. The list id and position stay the same.");
  console.log(`lists ${Number(lists?.n ?? 0)}`);
  console.log(`labels ${Number(labels?.n ?? 0)}`);
  console.log(`custom fields ${Number(fields?.n ?? 0)}`);
  console.log(`users ${Number(users?.n ?? 0)}`);
  console.log(`cards ${Number(cards?.n ?? 0)}`);
  console.log(`full access ${Number(fullAccess?.n ?? 0)}`);
  console.log(`marketing ${Number(marketing?.n ?? 0)}`);
  console.log("Access emails come from BOARD_FULL_ACCESS_EMAILS and BOARD_VIEW_ONLY_EMAILS, merged with this table. Addresses are not printed.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

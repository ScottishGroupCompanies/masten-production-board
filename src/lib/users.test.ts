import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { describe, test } from "node:test";
import { canEditBoard, canOpenUsers, isMachinePath, isUsersPath } from "./access";
import { parseEmailList, roleForVerifiedEmails } from "./allowlist";
import { preferredVerifiedEmails } from "./clerk-email";
import { clerkRetryDelayMs } from "./clerk-rate";
import type { Tx } from "./d1";
import { parseLoginEmail } from "./login-email";
import { hashPassword, passwordMatches } from "./password";
import { changeUserRole, insertUserRecord, prepareAllowlistUser, removeUserRecord, RETIRED_PASSWORD_HASH, type PreparedUser } from "./users";

describe("clerk rate limit", () => {
  test("waits on a 429 and ignores other failures", () => {
    assert.equal(clerkRetryDelayMs({ status: 429, retryAfter: 3 }), 3000);
    assert.equal(clerkRetryDelayMs({ status: 429, retryAfter: 30 }), 4000);
    assert.equal(clerkRetryDelayMs({ errors: [{ code: "too_many_requests" }] }), 1000);
    assert.equal(clerkRetryDelayMs(new Error("D1 DB is overloaded")), null);
    assert.equal(clerkRetryDelayMs({ status: 401 }), null);
  });
});

describe("login email", () => {
  test("accepts a placeholder .test address", () => {
    // Shape only. This is not a mailbox and it is not a seeded account.
    assert.equal(parseLoginEmail("david@masten.test"), "david@masten.test");
    assert.equal(parseLoginEmail("  David@Masten.TEST "), "david@masten.test");
    assert.equal(parseLoginEmail("david+board@masten.test"), "david+board@masten.test");
  });

  test("rejects addresses that are not a login", () => {
    assert.equal(parseLoginEmail(""), null);
    assert.equal(parseLoginEmail("david"), null);
    assert.equal(parseLoginEmail("david@"), null);
    assert.equal(parseLoginEmail("@masten.test"), null);
    assert.equal(parseLoginEmail("david masten@masten.test"), null);
    assert.equal(parseLoginEmail("david@@masten.test"), null);
  });
});

describe("password hash", () => {
  test("uses the same bcrypt check the login uses", () => {
    const hash = hashPassword("test-password");
    assert.match(hash, /^\$2[aby]\$08\$/);
    assert.equal(passwordMatches("test-password", hash), true);
    assert.equal(passwordMatches("other-password", hash), false);
  });
});

describe("allowlist input", () => {
  test("defaults the stored password column to a retired value and accepts marketing", () => {
    const prepared = prepareAllowlistUser({
      name: "  Ada   Lane ",
      email: "Ada.Lane@example.com",
      role: "marketing",
    });
    assert.deepEqual(
      { name: prepared.name, email: prepared.email, role: prepared.role, passwordHash: prepared.passwordHash },
      { name: "Ada Lane", email: "ada.lane@example.com", role: "marketing", passwordHash: RETIRED_PASSWORD_HASH },
    );
    assert.equal(prepared.passwordHash.startsWith("$2"), false);
  });

  test("rejects a bad role and an email that is not a login", () => {
    assert.throws(
      () => prepareAllowlistUser({ name: "Ada Lane", email: "ada.lane@example.com", role: "staff" }),
      /full access or marketing/,
    );
    assert.throws(
      () => prepareAllowlistUser({ name: "Ada Lane", email: "not-an-email", role: "admin" }),
      /email/i,
    );
  });
});

describe("server allowlist", () => {
  test("parses comma-separated emails and lets full access win", () => {
    assert.deepEqual(parseEmailList(" Ada@Example.com, ada@example.com, not-an-email, "), ["ada@example.com"]);
    assert.deepEqual(parseEmailList(undefined), []);
    assert.deepEqual(
      roleForVerifiedEmails(["view@example.com", "full@example.com"], ["full@example.com"], ["view@example.com", "full@example.com"]),
      { email: "full@example.com", role: "admin" },
    );
    assert.deepEqual(
      roleForVerifiedEmails(["View@Example.com"], [], ["view@example.com"]),
      { email: "view@example.com", role: "marketing" },
    );
    assert.equal(roleForVerifiedEmails(["other@example.com"], ["full@example.com"], ["view@example.com"]), null);
  });
});

describe("verified email", () => {
  test("uses only verified addresses and puts the primary first", () => {
    assert.deepEqual(
      preferredVerifiedEmails([
        { email: "Other@Example.com", verified: true, primary: false },
        { email: "Shop@Example.com", verified: true, primary: true },
        { email: "unverified@example.com", verified: false, primary: false },
      ]),
      ["shop@example.com", "other@example.com"],
    );
    assert.deepEqual(preferredVerifiedEmails([{ email: "shop@example.com", verified: false, primary: true }]), []);
  });
});

describe("machine routes", () => {
  test("keeps intake, webhooks, and cron off Clerk", () => {
    assert.equal(isMachinePath("/api/intake"), true);
    assert.equal(isMachinePath("/api/intake/orders"), true);
    assert.equal(isMachinePath("/api/intake/materials/in-use"), true);
    assert.equal(isMachinePath("/api/intake/history"), true);
    assert.equal(isMachinePath("/api/intake/uploads"), true);
    assert.equal(isMachinePath("/api/intake/uploads/register"), true);
    assert.equal(isMachinePath("/api/intake/uploads/put"), true);
    assert.equal(isMachinePath("/api/uploads"), false);
    assert.equal(isMachinePath("/api/uploads/complete"), false);
    assert.equal(isMachinePath("/api/intake/status-sync/pending"), true);
    assert.equal(isMachinePath("/api/intake/status-sync/ack"), true);
    assert.equal(isMachinePath("/api/intake/status-sync/history"), true);
    assert.equal(isMachinePath("/api/webhooks/clerk"), true);
    assert.equal(isMachinePath("/api/cron/daily"), true);
    assert.equal(isMachinePath("/api/board/revision"), false);
    assert.equal(isMachinePath("/api/attachments/abc"), false);
    assert.equal(isMachinePath("/api/intakefoo"), false);
  });
});

describe("users page access", () => {
  test("only full access may open /users or change the board", () => {
    assert.equal(isUsersPath("/users"), true);
    assert.equal(isUsersPath("/users/"), true);
    assert.equal(isUsersPath("/users-archive"), false);
    assert.equal(isUsersPath("/"), false);
    assert.equal(canOpenUsers("admin"), true);
    assert.equal(canOpenUsers("marketing"), false);
    assert.equal(canEditBoard("admin"), true);
    assert.equal(canEditBoard("marketing"), false);
  });
});

describe("last full-access person", () => {
  test("keeps one full-access person, and lets that person manage everyone else", async () => {
    const { tx } = openUsersDb();
    await add(tx, { id: "ada", email: "ada.lane@masten.test", name: "Ada Lane", role: "admin" });
    await add(tx, { id: "sam", email: "sam.cole@masten.test", name: "Sam Cole", role: "marketing" });
    await tx.run("insert into card_assignees (card_id, user_id) values ('card-ada', 'ada')");
    await tx.run("insert into card_assignees (card_id, user_id) values ('card-sam', 'sam')");

    await assert.rejects(changeUserRole(tx, "ada", "marketing"), /last full-access/);
    await assert.rejects(removeUserRecord(tx, "ada"), /last full-access/);
    assert.equal((await tx.all("select role from users where id = 'ada'"))[0]?.role, "admin");
    assert.equal((await tx.all("select user_id from card_assignees where user_id = 'ada'")).length, 1);

    await assert.rejects(
      insertUserRecord(tx, stored({ id: "dup", email: "ada.lane@masten.test", name: "Duplicate", role: "marketing" })),
      /already on the list/,
    );

    await changeUserRole(tx, "sam", "admin");
    await changeUserRole(tx, "ada", "marketing");
    assert.equal((await tx.all("select role from users where id = 'ada'"))[0]?.role, "marketing");
    await changeUserRole(tx, "ada", "admin");
    await removeUserRecord(tx, "ada");
    assert.equal((await tx.all("select id from users where id = 'ada'")).length, 0);
    assert.equal((await tx.all("select user_id from card_assignees where user_id = 'ada'")).length, 0);

    await assert.rejects(changeUserRole(tx, "sam", "marketing"), /last full-access/);
    await assert.rejects(removeUserRecord(tx, "sam"), /last full-access/);
    assert.equal((await tx.all("select role from users where id = 'sam'"))[0]?.role, "admin");
    assert.equal((await tx.all("select user_id from card_assignees where user_id = 'sam'")).length, 1);

    await add(tx, { id: "jo", email: "jo.park@masten.test", name: "Jo Park", role: "marketing" });
    await tx.run("insert into card_assignees (card_id, user_id) values ('card-jo', 'jo')");
    await removeUserRecord(tx, "jo");
    assert.equal((await tx.all("select id from users where id = 'jo'")).length, 0);
    assert.equal((await tx.all("select user_id from card_assignees where user_id = 'jo'")).length, 0);
    assert.equal((await tx.all("select id from users where id = 'sam'")).length, 1);
  });
});

function stored(user: { id: string; email: string; name: string; role: "admin" | "marketing" }): PreparedUser & {
  id: string;
  createdAt: string;
} {
  return {
    ...user,
    passwordHash: "not-a-login-hash",
    createdAt: "2026-11-24T00:00:00.000Z",
  };
}

async function add(tx: Tx, user: { id: string; email: string; name: string; role: "admin" | "marketing" }) {
  await insertUserRecord(tx, stored(user));
}

function openUsersDb(): { tx: Tx } {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    create table users (
      id text primary key,
      email text not null unique,
      name text not null,
      password_hash text not null,
      role text not null,
      created_at text not null
    );
    create table card_assignees (
      card_id text not null,
      user_id text not null,
      primary key (card_id, user_id)
    );
  `);
  const tx: Tx = {
    async all<T>(sql: string, args: (string | number | null)[] = []) {
      return db.prepare(sql).all(...args) as T[];
    },
    async run(sql: string, args: (string | number | null)[] = []) {
      db.prepare(sql).run(...args);
    },
  };
  return { tx };
}

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { clientMatches, groupClients, normalizeCustomerName, type ClientSourceCard } from "./client-directory";

function card(overrides: Partial<ClientSourceCard> & Pick<ClientSourceCard, "id" | "customerName" | "createdAt">): ClientSourceCard {
  return {
    phone: "",
    email: "",
    workOrderNumber: null,
    invoiceNumber: null,
    pieceIndex: null,
    pieceCount: null,
    size: "",
    artDescription: "",
    workingNotes: "",
    dueDate: null,
    updatedAt: overrides.createdAt,
    listName: "Matting",
    archived: false,
    historical: false,
    ...overrides,
  };
}

describe("client directory", () => {
  test("collapses punctuation and case into one name", () => {
    assert.equal(normalizeCustomerName("  Elena   Vásquez "), normalizeCustomerName("elena vasquez"));
    assert.equal(normalizeCustomerName("O'Brien & Sons"), "o brien and sons");
  });

  test("groups orders newest first and keeps a directory stub as contact info", () => {
    const clients = groupClients([
      card({
        id: "stub",
        customerName: "elena vasquez",
        phone: "303-555-0174",
        email: "elena@example.com",
        listName: "Master Customer List",
        artDescription: "Prefers texts.",
        createdAt: "2024-01-01T00:00:00.000Z",
      }),
      card({
        id: "old",
        customerName: "Elena Vasquez",
        phone: "(303) 555-0174",
        workOrderNumber: "100",
        invoiceNumber: "10",
        artDescription: "Older frame",
        createdAt: "2024-03-01T00:00:00.000Z",
        listName: "Completed 🎊",
        archived: true,
        historical: true,
      }),
      card({
        id: "new",
        customerName: "ELENA VASQUEZ",
        workOrderNumber: "200",
        invoiceNumber: "20",
        artDescription: "New frame",
        createdAt: "2025-06-01T00:00:00.000Z",
        listName: "Matting",
      }),
      card({
        id: "other",
        customerName: "Maya Ellison",
        phone: "720-555-0100",
        workOrderNumber: "300",
        createdAt: "2025-01-01T00:00:00.000Z",
      }),
    ]);
    assert.deepEqual(clients.map((client) => client.name), ["ELENA VASQUEZ", "Maya Ellison"]);
    const elena = clients[0];
    assert.equal(elena.phone, "(303) 555-0174");
    assert.equal(elena.email, "elena@example.com");
    assert.equal(elena.note, "Prefers texts.");
    assert.deepEqual(elena.orders.map((order) => order.id), ["new", "old"]);
    assert.equal(elena.orders[1].historical, true);
    assert.equal(elena.phones.length, 1);
  });

  test("matches a name or a phone", () => {
    const [client] = groupClients([
      card({ id: "a", customerName: "Maya Ellison", phone: "303-555-0148", createdAt: "2025-01-01T00:00:00.000Z" }),
    ]);
    assert.equal(clientMatches(client, "ellison"), true);
    assert.equal(clientMatches(client, "555-0148"), true);
    assert.equal(clientMatches(client, "720"), false);
    assert.equal(clientMatches(client, ""), true);
  });
});

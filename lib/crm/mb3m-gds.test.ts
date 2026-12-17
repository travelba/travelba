import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { gdsMoveWarning, gdsPdfWarning, mb3mAmadeusSentence } from "./mb3m-prep";
import { chargesWithoutGdsFlights, finishMb3mGds, gdsFlightsFromStay, mb3mKnownCustomerUid, mb3mPayerCustomerUid, planGdsFlights, readMb3mGdsPlan, type GdsFlight, type GdsRemoteInvoice, type Mb3mGdsPlan } from "./mb3m-gds";
import { mb3mRealm } from "./mb3m";
import { writeSharedMb3mParty } from "./mb3m-party";

function flight(patch: Partial<GdsFlight> = {}): GdsFlight {
  return {
    itemId: "item-1",
    label: "Rome → Paris",
    pnrs: ["ABC123"],
    amount: 420,
    startAt: "2026-11-02T09:00:00",
    passengers: [{ firstName: "Ada", lastName: "Lovelace" }],
    transactionId: "tx-flight",
    countsInStay: true,
    ...patch,
  };
}

function invoice(patch: Partial<GdsRemoteInvoice> = {}): GdsRemoteInvoice {
  return {
    number: "3001",
    refCommand: " abc123 ",
    folderId: null,
    cancelled: false,
    amount: 420,
    date: "2026-11-02",
    activityIds: [2],
    travelers: [{ firstName: "Ada", lastName: "Lovelace" }],
    ...patch,
  };
}

describe("vols déjà dans MB3M via Amadeus", () => {
  it("reconnaît le PNR sans tenir compte de la casse ni des espaces", () => {
    const plan = planGdsFlights({
      flights: [flight()],
      invoices: [invoice({ folderId: "01-0009" })],
      dossierFolderId: "01-0009",
    });
    assert.equal(plan.error, null);
    assert.equal(plan.covered[0]?.invoiceNumber, "3001");
    assert.equal(plan.covered[0]?.placement, "here");
    assert.equal(plan.suggestions.length, 0);
  });

  it("refuse quand deux factures portent le même PNR", () => {
    const plan = planGdsFlights({
      flights: [flight()],
      invoices: [invoice(), invoice({ number: "3002", folderId: "autre" })],
      dossierFolderId: "01-0009",
    });
    assert.match(plan.error || "", /ABC123/);
    assert.match(plan.error || "", /3001/);
    assert.match(plan.error || "", /3002/);
    assert.equal(plan.covered.length, 0);
  });

  it("garde le vol sans PNR et propose seulement une facture sans dossier", () => {
    const plan = planGdsFlights({
      flights: [flight({ pnrs: [], amount: 419.2 })],
      invoices: [
        invoice({ number: "3001", refCommand: "", folderId: null, amount: 420, date: "2026-11-03" }),
        invoice({ number: "3008", refCommand: "", folderId: "deja", amount: 420 }),
      ],
      dossierFolderId: null,
    });
    assert.equal(plan.covered.length, 0);
    assert.deepEqual(plan.suggestions.map((row) => row.invoiceNumber), ["3001"]);
  });

  it("ne déplace pas une facture déjà dans un autre dossier", () => {
    const plan = planGdsFlights({
      flights: [flight()],
      invoices: [invoice({ folderId: "01-autre" })],
      dossierFolderId: "01-0009",
    });
    assert.equal(plan.covered[0]?.placement, "other");
    assert.match(mb3mAmadeusSentence(plan.covered[0]!), /déjà dans MB3M via Amadeus \(facture n°3001\)/);
    assert.match(mb3mAmadeusSentence(plan.covered[0]!), /n’a pas été déplacée/);
  });

  it("retire la ligne du vol, ou sa part du montant du séjour", () => {
    const covered = planGdsFlights({
      flights: [flight({ transactionId: null, amount: 200 })],
      invoices: [invoice()],
      dossierFolderId: null,
    }).covered;
    const charges = chargesWithoutGdsFlights(
      [
        { id: "stay", external_id: null, amount: 800, kind: "booking", direction: "debit" },
        { id: "hotel", external_id: "booking:1:item:hotel", amount: 600, kind: "booking", direction: "debit" },
      ],
      covered
    );
    assert.equal(charges.find((row) => row.id === "stay")?.amount, 600);
    const own = chargesWithoutGdsFlights(
      [{ id: "tx-flight", external_id: "booking:1:item:item-1", amount: 420, kind: "booking", direction: "debit" }],
      planGdsFlights({ flights: [flight()], invoices: [invoice()], dossierFolderId: null }).covered
    );
    assert.equal(own.length, 0);
  });

  it("retire un vol dont le billet ou le PNR est déjà sur la pièce Amadeus", () => {
    const plan = planGdsFlights({
      flights: [flight({ pnrs: ["Z3XQXV"], tickets: ["0572401425997"], amount: 166.42, label: "Vol · Milan → Paris" })],
      invoices: [invoice({ number: "2333", refCommand: "", lineRefs: ["2401425997", "Z3XQXV"], folderId: "01-0002034", activityIds: [2, 22] })],
      dossierFolderId: "01-0002034",
    });
    assert.equal(plan.covered.length, 1);
    assert.equal(plan.covered[0]?.invoiceNumber, "2333");
    const charges = chargesWithoutGdsFlights(
      [{ id: "tx-flight", external_id: "booking:1:item:item-1", amount: 166.42, kind: "booking", direction: "debit" }],
      plan.covered
    );
    assert.equal(charges.length, 0);
  });

  it("retire le vol Air France déjà facturé sous le PNR Y2FYWL", () => {
    const plan = planGdsFlights({
      flights: [
        flight({
          label: "Air France Paris Charles-de-Gaulle à Marrakech Ménara",
          pnrs: ["Y2FYWL"],
          amount: 1197.44,
          transactionId: "tx-af",
        }),
      ],
      invoices: [
        invoice({
          number: "2005",
          refCommand: "Y2FYWL",
          folderId: null,
          amount: 1197.44,
          printed: true,
        }),
      ],
      dossierFolderId: "01-0002007",
    });
    assert.equal(plan.error, null);
    assert.equal(plan.covered[0]?.invoiceNumber, "2005");
    assert.equal(plan.covered[0]?.pnr, "Y2FYWL");
    assert.equal(plan.covered[0]?.placement, "move");
    const charges = chargesWithoutGdsFlights(
      [
        { id: "tx-af", external_id: "booking:1:item:item-1", amount: 1197.44, kind: "booking", direction: "debit" },
        { id: "fees", external_id: "booking:1:item:fees", amount: 561.19, kind: "booking", direction: "debit" },
      ],
      plan.covered
    );
    assert.deepEqual(charges.map((row) => row.id), ["fees"]);
    assert.equal(charges[0]?.amount, 561.19);
    assert.equal(mb3mKnownCustomerUid(null, ["92c5a491-b764-4c07-9a08-ebf0e56a21a4"]), "92c5a491-b764-4c07-9a08-ebf0e56a21a4");
    assert.equal(mb3mKnownCustomerUid("party-uid", ["autre"]), "party-uid");
  });

  it("lit le PNR de la carte", () => {
    const rows = gdsFlightsFromStay(
      [
        {
          id: "11111111-2222-4333-8444-555555555555",
          kind: "flight",
          title: "Rome → Paris",
          confirmation_ref: "abc123",
          amount: 210,
          start_at: "2026-11-02",
          details: { pnr: "abc123", passengers: [{ first_name: "Ada", last_name: "Lovelace" }] },
        },
      ],
      [
        {
          id: "tx-1",
          external_id: "booking:1:item:11111111-2222-4333-8444-555555555555",
          amount: 210,
          kind: "booking",
          direction: "debit",
        },
      ]
    );
    assert.deepEqual(rows[0]?.pnrs, ["ABC123"]);
    assert.equal(rows[0]?.transactionId, "tx-1");
  });

  it("relie la facture 2005 déjà soldée, sans second PDF ni second lien", async () => {
    const bookingId = "3d9eb840-dae8-4632-b755-f9e61e050b50";
    const itemId = "86ff0e83-235b-418f-91f1-3d64af55011e";
    const pieces: Record<string, unknown>[] = [
      {
        id: "invoice-2157",
        booking_id: bookingId,
        kind: "invoice",
        realm: mb3mRealm(),
        piece_number: "2157",
        folder_id: "01-0002007",
        printed_at: null,
        warning: null,
      },
    ];
    const documents: Record<string, unknown>[] = [
      {
        id: "doc-2005",
        booking_id: bookingId,
        file_name: "Facture n° 2005.pdf",
        visible_to_client: true,
      },
    ];
    function from(table: string) {
      const filters: [string, unknown][] = [];
      let op = "select";
      let payload: Record<string, unknown> | null = null;
      const rows = () => (table === "crm_mb3m_pieces" ? pieces : documents);
      const api = {
        select() {
          return api;
        },
        insert(value: Record<string, unknown>) {
          op = "insert";
          payload = value;
          return api;
        },
        update(value: Record<string, unknown>) {
          op = "update";
          payload = value;
          return api;
        },
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return api;
        },
        is() {
          return api;
        },
        not() {
          return api;
        },
        limit() {
          return api;
        },
        maybeSingle() {
          return Promise.resolve(one());
        },
        single() {
          return Promise.resolve(one());
        },
        then(resolve: (value: { data: unknown; error: null }) => void) {
          resolve(finish());
        },
      };
      function matching() {
        return rows().filter((row) => filters.every(([column, value]) => row[column] === value));
      }
      function finish() {
        if (op === "insert" && payload) {
          const row = { id: `${table}-${rows().length + 1}`, ...payload };
          rows().push(row);
          return { data: row, error: null };
        }
        if (op === "update" && payload) {
          for (const row of matching()) Object.assign(row, payload);
          return { data: null, error: null };
        }
        return { data: matching(), error: null };
      }
      function one() {
        const result = finish();
        const data = Array.isArray(result.data) ? result.data[0] || null : result.data;
        return { data, error: null };
      }
      return api;
    }
    const plan: Mb3mGdsPlan = {
      covered: [
        {
          itemId,
          label: "Air France Paris Charles-de-Gaulle à Marrakech Ménara",
          pnr: "Y2FYWL",
          invoiceNumber: "2005",
          transactionId: "8a9bd2f1-79de-4fb2-ac75-98a66e632e56",
          countsInStay: true,
          amount: 1197.44,
          folderId: null,
          placement: "move",
          printed: true,
          pieceUid: "b0ffa2ce-0adb-4ba9-8214-202609141014",
          moveWarning: null,
        },
      ],
      suggestions: [],
      invoices: [{ number: "2005", amount: 1197.44 }],
      customerUid: "92c5a491-b764-4c07-9a08-ebf0e56a21a4",
      folderId: "01-0002007",
      warnings: [],
    };
    let renders = 0;
    const deps = {
      changeFolder: async () => {
        throw new Error("Impossible de modifier une prestation dont la facture fournisseur associée est soldée");
      },
      renderPiece: async () => {
        renders += 1;
        return { bytes: Buffer.from("%PDF-1.4"), contentType: "application/pdf", fileName: "Facture.pdf" };
      },
    };
    const input = {
      bookingId,
      plan,
      folderId: "01-0002007",
      folderUid: "b127ebaa-8fcd-4399-99c2-202611021224",
      title: "Paris · Marrakech",
      dateStart: "2026-10-09",
      dateEnd: "2026-10-11",
      destination: "Marrakech",
      destinationIso: "MA",
    };
    const supabase = { from } as unknown as SupabaseClient;
    await finishMb3mGds(supabase, input, deps);
    await finishMb3mGds(supabase, { ...input, plan: { ...plan, warnings: [] } }, deps);
    const gds = pieces.filter((row) => row.kind === "gds");
    assert.equal(gds.length, 1);
    assert.equal(gds[0]?.piece_number, "2005");
    assert.equal(gds[0]?.document_id, "doc-2005");
    assert.equal(documents.length, 1);
    assert.equal(renders, 0);
    assert.match(String(pieces.find((row) => row.kind === "invoice")?.warning || ""), /soldée/);
    assert.match(gdsMoveWarning("2005", "facture fournisseur soldée"), /n’a pas été déplacée/);
    assert.match(gdsPdfWarning("2005", "MB3M n’a pas renvoyé le PDF.", false), /date d’impression/);
    assert.match(
      mb3mAmadeusSentence({
        label: "Vol",
        invoiceNumber: "2005",
        placement: "move",
        moveWarning: gdsMoveWarning("2005", "facture fournisseur soldée"),
      }),
      /soldée/
    );
  });

  it("dépose le PDF 2005 même sans date d’impression, et le dit si MB3M refuse", async () => {
    const bookingId = "3d9eb840-dae8-4632-b755-f9e61e050b50";
    const itemId = "86ff0e83-235b-418f-91f1-3d64af55011e";
    const pieces: Record<string, unknown>[] = [
      {
        id: "invoice-2157",
        booking_id: bookingId,
        kind: "invoice",
        realm: mb3mRealm(),
        piece_number: "2157",
        folder_id: "01-0002007",
        printed_at: null,
        warning: null,
      },
    ];
    const documents: Record<string, unknown>[] = [];
    function from(table: string) {
      const filters: [string, unknown][] = [];
      let op = "select";
      let payload: Record<string, unknown> | null = null;
      const rows = () => (table === "crm_mb3m_pieces" ? pieces : documents);
      const api = {
        select() {
          return api;
        },
        insert(value: Record<string, unknown>) {
          op = "insert";
          payload = value;
          return api;
        },
        update(value: Record<string, unknown>) {
          op = "update";
          payload = value;
          return api;
        },
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return api;
        },
        is() {
          return api;
        },
        not() {
          return api;
        },
        limit() {
          return api;
        },
        maybeSingle() {
          return Promise.resolve(one());
        },
        single() {
          return Promise.resolve(one());
        },
        then(resolve: (value: { data: unknown; error: null }) => void) {
          resolve(finish());
        },
      };
      function matching() {
        return rows().filter((row) => filters.every(([column, value]) => row[column] === value));
      }
      function finish() {
        if (op === "insert" && payload) {
          const row = { id: `${table}-${rows().length + 1}`, ...payload };
          rows().push(row);
          return { data: row, error: null };
        }
        if (op === "update" && payload) {
          for (const row of matching()) Object.assign(row, payload);
          return { data: null, error: null };
        }
        return { data: matching(), error: null };
      }
      function one() {
        const result = finish();
        const data = Array.isArray(result.data) ? result.data[0] || null : result.data;
        return { data, error: null };
      }
      return api;
    }
    const plan = (): Mb3mGdsPlan => ({
      covered: [
        {
          itemId,
          label: "Air France Paris Charles-de-Gaulle à Marrakech Ménara",
          pnr: "Y2FYWL",
          invoiceNumber: "2005",
          transactionId: "8a9bd2f1-79de-4fb2-ac75-98a66e632e56",
          countsInStay: true,
          amount: 1197.44,
          folderId: null,
          placement: "move",
          printed: false,
          pieceUid: "b0ffa2ce-0adb-4ba9-8214-202609141014",
          moveWarning: null,
        },
      ],
      suggestions: [],
      invoices: [{ number: "2005", amount: 1197.44 }],
      customerUid: "92c5a491-b764-4c07-9a08-ebf0e56a21a4",
      folderId: "01-0002007",
      warnings: [],
    });
    const input = {
      bookingId,
      folderId: "01-0002007",
      folderUid: "b127ebaa-8fcd-4399-99c2-202611021224",
      title: "Paris · Marrakech",
      dateStart: "2026-10-09",
      dateEnd: "2026-10-11",
      destination: "Marrakech",
      destinationIso: "MA",
    };
    let renders = 0;
    const supabase = { from } as unknown as SupabaseClient;
    await finishMb3mGds(supabase, { ...input, plan: plan() }, {
      changeFolder: async () => {
        throw new Error("Impossible de modifier une prestation dont la facture fournisseur associée est soldée");
      },
      renderPiece: async () => {
        renders += 1;
        return { bytes: Buffer.from("%PDF-1.4"), contentType: "application/pdf", fileName: "Facture.pdf" };
      },
      upload: async () => "bookings/stored.pdf",
    });
    await finishMb3mGds(supabase, { ...input, plan: plan() }, {
      changeFolder: async () => {
        throw new Error("Impossible de modifier une prestation dont la facture fournisseur associée est soldée");
      },
      renderPiece: async () => {
        renders += 1;
        return { bytes: Buffer.from("%PDF-1.4"), contentType: "application/pdf", fileName: "Facture.pdf" };
      },
      upload: async () => "bookings/stored.pdf",
    });
    const gds = pieces.filter((row) => row.kind === "gds");
    assert.equal(gds.length, 1);
    assert.equal(documents.length, 1);
    assert.equal(documents[0]?.visible_to_client, true);
    assert.equal(documents[0]?.file_name, "Facture n° 2005.pdf");
    assert.equal(gds[0]?.document_id, documents[0]?.id);
    assert.ok(gds[0]?.printed_at);
    assert.equal(renders, 1);
    documents.length = 0;
    const stored = pieces.find((row) => row.kind === "gds");
    if (stored) {
      stored.document_id = null;
      stored.printed_at = null;
    }
    const refused = plan();
    await finishMb3mGds(
      supabase,
      { ...input, plan: refused },
      {
        changeFolder: async () => ({ number: "2005", folderId: "01-0002007" }),
        renderPiece: async () => {
          throw new Error("MB3M n’a pas renvoyé le PDF.");
        },
        upload: async () => "unused",
      }
    );
    assert.equal(documents.length, 0);
    assert.match(refused.warnings.join(" "), /n’a pas pu être récupéré/);
    assert.match(refused.warnings.join(" "), /date d’impression/);
    assert.match(String(pieces.find((row) => row.kind === "invoice")?.warning || ""), /n’a pas pu être récupéré/);
  });

  it("découpe plusieurs PNR dans le même champ", () => {
    const itemId = "11111111-2222-4333-8444-555555555555";
    const rows = gdsFlightsFromStay(
      [
        {
          id: itemId,
          kind: "flight",
          title: "Tel Aviv → Paris",
          confirmation_ref: "ZZFU5B;ZZEUC8",
          amount: 400,
          start_at: "2026-06-01",
          details: { pnr: "zzfu5b / zzeuc8" },
        },
      ],
      []
    );
    assert.deepEqual(rows[0]?.pnrs, ["ZZFU5B", "ZZEUC8"]);
    const plan = planGdsFlights({
      flights: rows,
      invoices: [
        {
          number: "4542",
          refCommand: "ZZFU5B",
          folderId: null,
          cancelled: false,
          amount: 400,
          date: "2026-06-01",
          activityIds: [2],
          travelers: [],
          printed: true,
        },
      ],
      dossierFolderId: null,
    });
    assert.equal(plan.covered[0]?.pnr, "ZZFU5B");
    assert.equal(plan.covered[0]?.invoiceNumber, "4542");
  });

  it("retrouve le client JOHN DALIA déjà lié sur la fiche de Jonathan, sans company_id", async () => {
    const company = "70bae776-1111-4111-8111-111111111111";
    const benFiche = "ae1b0c08-5555-4555-8555-555555555555";
    const jonFiche = "a56b13c7-6666-4666-8666-666666666666";
    const booking = "01430000-0000-4000-8000-000000000143";
    const uid = "7106f0e3-a0db-46eb-8e65-ad939a571201";
    const party = {
      id: "c8603433-aea2-4e9d-9c3d-b41f83527a8f",
      billing_company_id: jonFiche,
      company_id: null as string | null,
      mb3m_uid: uid,
      realm: mb3mRealm(),
      customer_id: "661586c3-3333-4333-8333-333333333333",
    };
    const tables: Record<string, Record<string, unknown>[]> = {
      crm_bookings: [{ id: booking, company_id: null, payer_kind: "company", customer_id: "bdcec465-2222-4222-8222-222222222222", billing_company_id: benFiche }],
      crm_billing_companies: [
        { id: benFiche, shared_company_id: company },
        { id: jonFiche, shared_company_id: company },
      ],
      crm_mb3m_parties: [party],
      crm_mb3m_pieces: [],
      crm_company_members: [],
    };
    const admin = memoryAdmin(tables);
    const found = await mb3mPayerCustomerUid(admin, {
      payerId: "bdcec465-2222-4222-8222-222222222222",
      billingCompanyId: benFiche,
      bookingId: booking,
    });
    assert.equal(found.uid, uid);
    assert.equal(found.sharedCompanyId, company);
    await writeSharedMb3mParty(admin, {
      customerId: "bdcec465-2222-4222-8222-222222222222",
      sharedCompanyId: company,
      billingCompanyId: benFiche,
      uid,
      partnerId: null,
    });
    assert.equal(tables.crm_mb3m_parties.length, 1);
    assert.equal(party.company_id, company);
    assert.equal(party.mb3m_uid, uid);
    const second = {
      id: "second-party",
      billing_company_id: benFiche,
      company_id: null,
      mb3m_uid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      realm: mb3mRealm(),
      customer_id: "bdcec465-2222-4222-8222-222222222222",
    };
    tables.crm_mb3m_parties.push(second);
    party.company_id = null;
    await assert.rejects(
      () =>
        writeSharedMb3mParty(admin, {
          customerId: "bdcec465-2222-4222-8222-222222222222",
          sharedCompanyId: company,
          billingCompanyId: benFiche,
          uid,
          partnerId: null,
        }),
      /Plusieurs clients MB3M/
    );
  });

  it("une société sans client MB3M ne bloque pas la recherche Amadeus", async () => {
    const company = "70bae776-1111-4111-8111-111111111111";
    const benFiche = "ae1b0c08-5555-4555-8555-555555555555";
    const booking = "01430000-0000-4000-8000-000000000143";
    const admin = memoryAdmin({
      crm_bookings: [{ id: booking, company_id: null, payer_kind: "company", customer_id: "bdcec465-2222-4222-8222-222222222222", billing_company_id: benFiche }],
      crm_billing_companies: [{ id: benFiche, shared_company_id: company }],
      crm_mb3m_parties: [],
      crm_mb3m_pieces: [],
      crm_company_members: [],
    });
    const plan = await readMb3mGdsPlan(admin, {
      bookingId: booking,
      payerId: "bdcec465-2222-4222-8222-222222222222",
      billingCompanyId: benFiche,
      folderId: null,
      items: [
        {
          id: "11111111-2222-4333-8444-555555555555",
          kind: "flight",
          title: "Vol",
          confirmation_ref: "ZZFU5B",
          amount: 100,
          details: {},
        },
      ],
      charges: [],
    });
    assert.equal(plan.customerUid, null);
    assert.deepEqual(plan.covered, []);
    const personal = "92c5a491-b764-4c07-9a08-ebf0e56a21a4";
    const withPerson = memoryAdmin({
      crm_bookings: [
        { id: booking, company_id: company, payer_kind: "company", customer_id: "661586c3-3333-4333-8333-333333333333", billing_company_id: null },
        { id: "perso-1", company_id: null, customer_id: "661586c3-3333-4333-8333-333333333333", billing_company_id: null },
      ],
      crm_billing_companies: [],
      crm_mb3m_parties: [],
      crm_mb3m_pieces: [{ booking_id: "perso-1", customer_uid: personal, realm: mb3mRealm() }],
      crm_company_members: [{ customer_id: "661586c3-3333-4333-8333-333333333333", company_id: company, left_at: null }],
    });
    const reused = await mb3mPayerCustomerUid(withPerson, {
      payerId: "661586c3-3333-4333-8333-333333333333",
      billingCompanyId: null,
      bookingId: booking,
    });
    assert.equal(reused.uid, personal);
    assert.equal(reused.sharedCompanyId, company);
  });

  it("un dossier personnel ne part pas sur le client MB3M de la société", async () => {
    const company = "70bae776-1111-4111-8111-111111111111";
    const jonFiche = "a56b13c7-6666-4666-8666-666666666666";
    const booking = "00730000-0000-4000-8000-000000000073";
    const companyUid = "7106f0e3-a0db-46eb-8e65-ad939a571201";
    const member = "661586c3-3333-4333-8333-333333333333";
    const admin = memoryAdmin({
      crm_bookings: [
        {
          id: booking,
          company_id: company,
          payer_kind: "personal",
          customer_id: member,
          billing_company_id: null,
        },
      ],
      crm_billing_companies: [{ id: jonFiche, shared_company_id: company }],
      crm_mb3m_parties: [
        {
          id: "c8603433-aea2-4e9d-9c3d-b41f83527a8f",
          billing_company_id: jonFiche,
          company_id: company,
          mb3m_uid: companyUid,
          realm: mb3mRealm(),
          customer_id: member,
        },
      ],
      crm_mb3m_pieces: [],
      crm_company_members: [{ customer_id: member, company_id: company, left_at: null }],
    });
    const found = await mb3mPayerCustomerUid(admin, {
      payerId: member,
      billingCompanyId: null,
      bookingId: booking,
    });
    assert.equal(found.sharedCompanyId, null);
    assert.notEqual(found.uid, companyUid);
  });

  it("une facture MB3M illisible n’empêche pas de préparer la pièce", async () => {
    delete process.env.VERCEL_ENV;
    process.env.MB3M_API_USER = "agent@partner";
    process.env.MB3M_API_PASSWORD = "secret-value";
    const payer = "bdcec465-2222-4222-8222-222222222222";
    const booking = "00150000-0000-4000-8000-000000000015";
    const admin = memoryAdmin({
      crm_bookings: [{ id: booking, customer_id: payer, payer_kind: "personal", billing_company_id: null, company_id: null }],
      crm_billing_companies: [],
      crm_mb3m_parties: [{ customer_id: payer, billing_company_id: null, mb3m_uid: "uid-client", realm: mb3mRealm(), company_id: null }],
      crm_mb3m_pieces: [],
      crm_company_members: [],
    });
    const bodies: string[] = [];
    let reads = 0;
    const plan = await readMb3mGdsPlan(admin, {
      bookingId: booking,
      payerId: payer,
      billingCompanyId: null,
      folderId: "01-0002034",
      items: [
        {
          id: "11111111-2222-4333-8444-555555555555",
          kind: "flight",
          title: "Milan → Paris",
          confirmation_ref: "Z3XQXV",
          amount: 166.42,
          details: { ticket_numbers: ["0572401425997"] },
        },
      ],
      charges: [
        {
          id: "tx",
          external_id: "booking:stay:item:11111111-2222-4333-8444-555555555555",
          amount: 166.42,
          direction: "debit",
          kind: "booking",
        },
      ],
      fetchImpl: async (_url, init) => {
        const body = String(init?.body);
        bodies.push(body);
        if (body.includes("FolderFindPiecesQuery")) {
          return new Response(
            `<FindAllPiecesResponse><ResultCode>1</ResultCode><TotalCount>1</TotalCount><Invoice><Number>2333</Number><RefCommand></RefCommand><FolderId>01-0009999</FolderId></Invoice></FindAllPiecesResponse>`
          );
        }
        reads += 1;
        if (reads === 1) return new Response(`<Fault><faultstring>ContractFilter mismatch</faultstring></Fault>`, { status: 500 });
        return new Response(`<Fault><faultstring>Internal Server Error</faultstring></Fault>`, { status: 500 });
      },
    });
    assert.equal(bodies.some((body) => body.includes("PieceGetInvoiceRequest")), false);
    assert.equal(bodies.some((body) => body.includes("<IncludeLines>true</IncludeLines>")), true);
    assert.match(plan.warnings.join(" "), /n° 2333/);
    assert.match(plan.warnings.join(" "), /n’a pas pu être lue/);
    assert.equal(plan.covered.length, 0);
  });

  it("adopte le client société avant de lire les plans Amadeus", () => {
    const source = readFileSync(new URL("./grouped-invoice-run.ts", import.meta.url), "utf8");
    const body = source.slice(source.indexOf("async function syncGroupedMb3m"), source.indexOf("async function orderedBookingIds"));
    const adopt = body.indexOf("readSharedMb3mParty");
    const gds = body.indexOf("loadMb3mInvoiceContext");
    assert.ok(adopt > 0);
    assert.ok(gds > adopt);
  });
});

function memoryAdmin(tables: Record<string, Record<string, unknown>[]>): SupabaseClient {
  return {
    from(table: string) {
      const filters: { kind: string; col: string; val: unknown }[] = [];
      let patch: Record<string, unknown> | null = null;
      const matched = () =>
        (tables[table] || []).filter((row) =>
          filters.every((filter) => {
            if (filter.kind === "eq") return row[filter.col] === filter.val;
            if (filter.kind === "neq") return row[filter.col] !== filter.val;
            if (filter.kind === "in") return (filter.val as unknown[]).includes(row[filter.col]);
            if (filter.kind === "is") return filter.val == null ? row[filter.col] == null : row[filter.col] === filter.val;
            if (filter.kind === "not") return row[filter.col] != null;
            return true;
          })
        );
      const api = {
        select() {
          return api;
        },
        eq(col: string, val: unknown) {
          filters.push({ kind: "eq", col, val });
          return api;
        },
        neq(col: string, val: unknown) {
          filters.push({ kind: "neq", col, val });
          return api;
        },
        in(col: string, val: unknown) {
          filters.push({ kind: "in", col, val });
          return api;
        },
        is(col: string, val: unknown) {
          filters.push({ kind: "is", col, val });
          return api;
        },
        not(col: string) {
          filters.push({ kind: "not", col, val: null });
          return api;
        },
        or() {
          return api;
        },
        limit() {
          return api;
        },
        order() {
          return api;
        },
        update(next: Record<string, unknown>) {
          patch = next;
          return api;
        },
        insert(next: Record<string, unknown>) {
          (tables[table] || (tables[table] = [])).push(next);
          return api;
        },
        maybeSingle: async () => ({ data: matched()[0] || null, error: null }),
        then(resolve: (value: { data: Record<string, unknown>[]; error: null }) => unknown, reject?: (reason: unknown) => unknown) {
          if (patch) {
            for (const row of matched()) Object.assign(row, patch);
          }
          return Promise.resolve({ data: matched(), error: null as null }).then(resolve, reject);
        },
      };
      return api;
    },
  } as unknown as SupabaseClient;
}

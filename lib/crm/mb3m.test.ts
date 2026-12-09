import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  Mb3mError,
  MB3M_ADDRESS_ELEMENTS,
  MB3M_ALLOWED_CALLS,
  MB3M_CREDIT_NOTE_REFUSAL,
  mb3mActivityId,
  mb3mAddCreditNote,
  mb3mAddInvoice,
  mb3mAgencyNames,
  mb3mBlockedOnProduction,
  mb3mCancelInvoice,
  mb3mCivilityFromSex,
  mb3mConfigured,
  mb3mCreditNoteAllowed,
  mb3mDefaultProviderId,
  mb3mEntityUid,
  mb3mFaultDetail,
  mb3mIssueField,
  mb3mOperationMessage,
  mb3mCollectCompanies,
  mb3mCountryCode,
  mb3mFindCompanies,
  mb3mFindPersons,
  selectMb3mCompany,
  linesXml,
  mb3mPartnerCode,
  mb3mPdfBytes,
  mb3mPieceState,
  mb3mRealm,
  mb3mRenderPiece,
  mb3mSaveCompany,
  mb3mSaveFolder,
  mb3mChangeFolder,
  mb3mFindCustomerPayments,
  mb3mInvoiceCustomerUid,
  mb3mReadInvoiceCustomer,
  mb3mReadPayment,
  mb3mFindCustomerPieces,
  mb3mLettrageFromXml,
  mb3mReadLettrage,
  mb3mGetInvoice,
  mb3mPieceGetRequest,
  MB3M_PAYMENT_MODES,
  mb3mPaymentAccount,
  mb3mPaymentReference,
  mb3mResetBankAccountCache,
  mb3mCustomerIdentityXml,
  mb3mSavePayment,
  mb3mSavePerson,
  mb3mPrestationActivityId,
  mb3mSoap,
  mb3mWriteMatching,
  mb3mSingleAgencyUid,
  mb3mXmlText,
} from "./mb3m";
import { mb3mDossierLines } from "./mb3m-account";
import { mb3mInvoiceLine } from "./mb3m-invoice";

const previous = {
  user: process.env.MB3M_API_USER,
  password: process.env.MB3M_API_PASSWORD,
  activity: process.env.MB3M_ACTIVITY_ID,
  prodUser: process.env.MB3M_PROD_API_USER,
  prodPassword: process.env.MB3M_PROD_API_PASSWORD,
  prodActivity: process.env.MB3M_PROD_ACTIVITY_ID,
  provider: process.env.MB3M_PROVIDER_ID,
  prodProvider: process.env.MB3M_PROD_PROVIDER_ID,
  vercel: process.env.VERCEL_ENV,
  creditNote: process.env.MB3M_ALLOW_CREDIT_NOTE,
};

afterEach(() => {
  restore("MB3M_API_USER", previous.user);
  restore("MB3M_API_PASSWORD", previous.password);
  restore("MB3M_ACTIVITY_ID", previous.activity);
  restore("MB3M_PROD_API_USER", previous.prodUser);
  restore("MB3M_PROD_API_PASSWORD", previous.prodPassword);
  restore("MB3M_PROD_ACTIVITY_ID", previous.prodActivity);
  restore("MB3M_PROVIDER_ID", previous.provider);
  restore("MB3M_PROD_PROVIDER_ID", previous.prodProvider);
  restore("VERCEL_ENV", previous.vercel);
  restore("MB3M_ALLOW_CREDIT_NOTE", previous.creditNote);
});

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function arm() {
  delete process.env.VERCEL_ENV;
  delete process.env.MB3M_PROVIDER_ID;
  delete process.env.MB3M_PROD_PROVIDER_ID;
  process.env.MB3M_API_USER = "agent@partner";
  process.env.MB3M_API_PASSWORD = "secret-value";
}

function mainAddressElements(body: string) {
  const inner = body.split("<MainAddress>")[1]?.split("</MainAddress>")[0] || "";
  return [...inner.matchAll(/<([A-Za-z0-9]+)(?:\s[^>]*)?>/g)].map((match) => match[1]);
}

describe("client MB3M Partners", () => {
  it("ignore les identifiants de test en production Travelba", () => {
    process.env.MB3M_API_USER = "agent@partner";
    process.env.MB3M_API_PASSWORD = "secret-value";
    process.env.MB3M_ACTIVITY_ID = "3";
    delete process.env.MB3M_PROD_API_USER;
    delete process.env.MB3M_PROD_API_PASSWORD;
    delete process.env.MB3M_PROD_ACTIVITY_ID;
    process.env.VERCEL_ENV = "production";
    assert.equal(mb3mRealm(), "production");
    assert.equal(mb3mBlockedOnProduction(), true);
    assert.equal(mb3mConfigured(), false);
    assert.equal(mb3mActivityId(), null);
    assert.equal(mb3mPartnerCode("11111111-2222-4333-8444-555555555555"), "11111111222243");
  });

  it("en production, lit les identifiants d’agence et ignore ceux du test", () => {
    process.env.VERCEL_ENV = "production";
    process.env.MB3M_API_USER = "agent@partner";
    process.env.MB3M_API_PASSWORD = "secret-value";
    process.env.MB3M_ACTIVITY_ID = "3";
    process.env.MB3M_PROD_API_USER = "agence";
    process.env.MB3M_PROD_API_PASSWORD = "prod-secret";
    process.env.MB3M_PROD_ACTIVITY_ID = "12";
    assert.equal(mb3mConfigured(), true);
    assert.equal(mb3mActivityId(), 12);
  });

  it("hors production, ignore les identifiants d’agence", () => {
    delete process.env.VERCEL_ENV;
    delete process.env.MB3M_API_USER;
    delete process.env.MB3M_API_PASSWORD;
    delete process.env.MB3M_ACTIVITY_ID;
    process.env.MB3M_PROD_API_USER = "agence";
    process.env.MB3M_PROD_API_PASSWORD = "prod-secret";
    process.env.MB3M_PROD_ACTIVITY_ID = "12";
    assert.equal(mb3mRealm(), "test");
    assert.equal(mb3mConfigured(), false);
    assert.equal(mb3mActivityId(), null);
  });

  it("une preview garde la base de test même si les identifiants d’agence sont présents", () => {
    process.env.VERCEL_ENV = "preview";
    process.env.MB3M_API_USER = "agent@partner";
    process.env.MB3M_API_PASSWORD = "secret-value";
    process.env.MB3M_ACTIVITY_ID = "3";
    process.env.MB3M_PROD_API_USER = "agence";
    process.env.MB3M_PROD_API_PASSWORD = "prod-secret";
    process.env.MB3M_PROD_ACTIVITY_ID = "12";
    assert.equal(mb3mRealm(), "test");
    assert.equal(mb3mConfigured(), true);
    assert.equal(mb3mActivityId(), 3);
  });

  it("une faute SOAP remonte son message et garde le détail pour les logs", async () => {
    arm();
    const logged: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => logged.push(args.map(String).join(" "));
    try {
      await assert.rejects(
        mb3mAgencyNames(async () =>
          new Response(
            `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultcode>s:Server</faultcode><faultstring>Nullable object must have a value.</faultstring><detail><ExceptionDetail><Message>Nullable object must have a value.</Message><StackTrace>   at System.ThrowHelper.ThrowInvalidOperationException()&#xD;   at Mb3m.Billing.ActivityVat.Rate()</StackTrace><Type>System.InvalidOperationException</Type></ExceptionDetail></detail></s:Fault></s:Body></s:Envelope>`,
            { status: 500 }
          )
        ),
        (error: unknown) => error instanceof Mb3mError && error.message === "Nullable object must have a value."
      );
    } finally {
      console.error = original;
    }
    assert.equal(logged.length, 1);
    assert.match(logged[0], /System\.InvalidOperationException/);
    assert.match(logged[0], /ActivityVat\.Rate/);
    assert.equal(mb3mFaultDetail("<x/>"), "");
  });

  it("pose l’agence unique de la base sur le dossier et la pièce, pas quand il y en a plusieurs", async () => {
    arm();
    const agencies = (names: string[]) => async () =>
      new Response(
        `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><GetAgenciesResponse xmlns="http://schemas.mb3m.fr/Partners"><GetAgenciesResult>${names
          .map((name, index) => `<Agency><DisplayName>${name}</DisplayName><Uid>aaaaaaa${index}-0000-0000-0000-000000000000</Uid></Agency>`)
          .join("")}</GetAgenciesResult></GetAgenciesResponse></s:Body></s:Envelope>`
      );
    assert.equal(await mb3mSingleAgencyUid(agencies(["Travel Business Agency"])), "aaaaaaa0-0000-0000-0000-000000000000");
    assert.equal(await mb3mSingleAgencyUid(agencies(["Agence 1060", "Agence 1750"])), null);

    let body = "";
    const folder = await mb3mSaveFolder(
      {
        customerUid: "6759c8c7-2cb1-40a7-a9e8-91eaf71c8623",
        title: "Séjour",
        folderType: "Prestation",
        dateStart: "2026-10-08",
        dateEnd: "2026-10-11",
        agencyUid: "ba3e9d2d-c2a5-4872-b5d2-99e74b483831",
      },
      async (_url, init) => {
        body = String(init?.body);
        return new Response(
          `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><FolderOperationResponse xmlns="http://schemas.mb3m.fr/Partners"><Result><Agency><Uid>ba3e9d2d-c2a5-4872-b5d2-99e74b483831</Uid></Agency><CustomerIdentity><Uid>6759c8c7-2cb1-40a7-a9e8-91eaf71c8623</Uid></CustomerIdentity><Id>01-0002000</Id><Uid>b74cb0fe-afc2-4210-92a1-202610141546</Uid></Result><ResultCode>1</ResultCode></FolderOperationResponse></s:Body></s:Envelope>`
        );
      }
    );
    assert.ok(body.includes("<Folder><Agency><Uid>ba3e9d2d-c2a5-4872-b5d2-99e74b483831</Uid></Agency><CustomerIdentity>"));
    assert.ok(body.includes(mb3mCustomerIdentityXml("6759c8c7-2cb1-40a7-a9e8-91eaf71c8623")));
    assert.deepEqual(folder, { id: "01-0002000", uid: "b74cb0fe-afc2-4210-92a1-202610141546" });

    let invoiceBody = "";
    await mb3mAddInvoice(
      {
        folderId: "01-0002000",
        customerUid: "6759c8c7-2cb1-40a7-a9e8-91eaf71c8623",
        title: "Séjour",
        lines: [{ label: "Hôtel", quantity: 1, netPriceUnit: 100, netPriceTotal: 100, marginUnit: 10 }],
        agencyUid: "ba3e9d2d-c2a5-4872-b5d2-99e74b483831",
      },
      async (_url, init) => {
        invoiceBody = String(init?.body);
        return new Response(
          `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><FolderOperationResponse xmlns="http://schemas.mb3m.fr/Partners"><Result><Invoices><Invoice><Number>2051</Number><Uid>11111111-1111-1111-1111-111111111111</Uid></Invoice></Invoices></Result><ResultCode>1</ResultCode></FolderOperationResponse></s:Body></s:Envelope>`
        );
      }
    );
    assert.ok(invoiceBody.includes("<Invoice><Agency><Uid>ba3e9d2d-c2a5-4872-b5d2-99e74b483831</Uid></Agency><CustomerIdentity>"));
    assert.ok(invoiceBody.includes(mb3mCustomerIdentityXml("6759c8c7-2cb1-40a7-a9e8-91eaf71c8623")));
    assert.equal(invoiceBody.includes("<ProviderId>"), false);
  });

  it("crée une fiche et lit l’identifiant renvoyé", async () => {
    arm();
    let action = "";
    let body = "";
    let authorization = "";
    const saved = await mb3mSavePerson(
      {
        partnerId: "TBAPROBE000001",
        civility: "Mr",
        firstName: "Probe",
        name: "TRAVELBA & CIE",
        email: "probe.travelba@example.invalid",
        birthDate: "1984-03-12",
        country: "FR",
        mobileNumber: "+33600000000",
        phoneNumber: "+33100000000",
        address: {
          name: "Probe Travelba",
          line1: "1 rue du Test",
          postalCode: "75001",
          city: "Paris",
          countryCode: "FR",
        },
      },
      async (_url, init) => {
        action = String(new Headers(init?.headers).get("SOAPAction"));
        authorization = String(new Headers(init?.headers).get("Authorization"));
        body = String(init?.body);
        return new Response(
          `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><CustomerOperationResponse xmlns="http://schemas.mb3m.fr/Partners"><ResultCode>1</ResultCode><Result><Id>TBAPROBE000001</Id><Person><Name>TRAVELBA &amp; CIE</Name></Person><Uid>ac53a900-3ab4-4e41-bfce-0af005dfde72</Uid></Result></CustomerOperationResponse></s:Body></s:Envelope>`
        );
      }
    );
    assert.equal(action, '"http://schemas.mb3m.fr/Partners/ICustomerService/Save"');
    assert.equal(authorization.startsWith("Basic "), true);
    assert.equal(Buffer.from(authorization.slice(6), "base64").toString("utf8"), "agent@partner:secret-value");
    assert.equal(body.includes("secret-value"), false);
    assert.equal(body.includes("TRAVELBA &amp; CIE"), true);
    const personOrder = [
      "<Id>TBAPROBE000001</Id>",
      "<BirthDate>1984-03-12T00:00:00</BirthDate>",
      "<Civility>Mr</Civility>",
      "<Country>FR</Country>",
      "<Email>probe.travelba@example.invalid</Email>",
      "<FirstName>Probe</FirstName>",
      "<MainAddress>",
      "<MobileNumber>+33600000000</MobileNumber>",
      "<Name>TRAVELBA",
      "<PhoneNumber>+33100000000</PhoneNumber>",
    ].map((needle) => body.indexOf(needle));
    assert.ok(personOrder.every((index) => index >= 0), body);
    assert.deepEqual(personOrder, [...personOrder].sort((left, right) => left - right));
    assert.ok(body.indexOf("<Id>TBAPROBE000001</Id>") < body.indexOf("<Person>"));
    assert.equal(saved.uid, "ac53a900-3ab4-4e41-bfce-0af005dfde72");
    assert.equal(saved.partnerId, "TBAPROBE000001");
  });

  it("remonte le message quand la facture est refusée", async () => {
    arm();
    await assert.rejects(
      () =>
        mb3mAddInvoice(
          {
            folderId: "22-AAAAAAA",
            customerUid: "ac53a900-3ab4-4e41-bfce-0af005dfde72",
            title: "Sonde",
            lines: [{ label: "Forfait", quantity: 1, netPriceUnit: 10, netPriceTotal: 10 }],
          },
          async () =>
            new Response(
              `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><FolderOperationResponse xmlns="http://schemas.mb3m.fr/Partners"><Message>Prestation sans activité/prestationcomp !&#xD;\nParameter name: infoPresta</Message><ResultCode>-1</ResultCode></FolderOperationResponse></s:Body></s:Envelope>`
            )
        ),
      (error: unknown) => {
        assert.ok(error instanceof Mb3mError);
        assert.equal(error.resultCode, -1);
        assert.match(error.message, /activité/);
        return true;
      }
    );
  });

  it("ajoute Details au message quand MB3M refuse la pièce", async () => {
    arm();
    const xml = `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><FolderOperationResponse xmlns="http://schemas.mb3m.fr/Partners"><Message>Une erreur s'est produite durant l'enregistrement de la facture</Message><Details>Code interne -22 : Impossible de sauvegarder la pièce car une prestation de billetterie n'a pas de commission renseignée.</Details><ResultCode>-504</ResultCode></FolderOperationResponse></s:Body></s:Envelope>`;
    assert.equal(
      mb3mOperationMessage(xml),
      "Une erreur s'est produite durant l'enregistrement de la facture — Code interne -22 : Impossible de sauvegarder la pièce car une prestation de billetterie n'a pas de commission renseignée."
    );
    await assert.rejects(
      () =>
        mb3mAddInvoice(
          {
            folderId: "22-AAAAAAA",
            customerUid: "ac53a900-3ab4-4e41-bfce-0af005dfde72",
            title: "Sonde",
            lines: [{ label: "Vol", quantity: 1, netPriceUnit: 400, netPriceTotal: 400, activityId: 2, marginUnit: 0 }],
          },
          async () => new Response(xml)
        ),
      (error: unknown) => {
        assert.ok(error instanceof Mb3mError);
        assert.equal(error.resultCode, -504);
        assert.match(error.message, /code interne -22/i);
        assert.match(error.message, /billetterie/);
        return true;
      }
    );
  });

  it("place l’activité avant le libellé et garde le dernier numéro", async () => {
    arm();
    let body = "";
    const invoice = await mb3mAddInvoice(
      {
        folderId: "22-0000025",
        customerUid: "ac53a900-3ab4-4e41-bfce-0af005dfde72",
        title: "Sonde",
        lines: [{ label: "Hôtel", quantity: 1, netPriceUnit: 10, netPriceTotal: 10, activityId: 3 }],
      },
      async (_url, init) => {
        body = String(init?.body);
        return new Response(
          `<s:Envelope><s:Body><FolderOperationResponse><ResultCode>1</ResultCode><Invoices><Invoice><Number>4529</Number></Invoice><Invoice><Number>4531</Number></Invoice></Invoices></FolderOperationResponse></s:Body></s:Envelope>`
        );
      }
    );
    assert.ok(body.indexOf("<ActivityId>3</ActivityId>") < body.indexOf("<Label>Hôtel</Label>"));
    assert.equal(invoice.number, "4531");
  });

  it("écrit la marge dans l’ordre du schéma, sans note de ligne, et omet la marge sans coût pointé", async () => {
    arm();
    let body = "";
    await mb3mAddInvoice(
      {
        folderId: "22-0000025",
        customerUid: "ac53a900-3ab4-4e41-bfce-0af005dfde72",
        title: "Sonde",
        lines: [
          { label: "Hôtel", quantity: 1, netPriceUnit: 1200, netPriceTotal: 1200, activityId: 7, marginUnit: -50.5, note: "Fournisseur : RIAD" },
          { label: "Vol", quantity: 1, netPriceUnit: 400, netPriceTotal: 400, activityId: 2 },
        ],
      },
      async (_url, init) => {
        body = String(init?.body);
        return new Response(
          `<s:Envelope><s:Body><FolderOperationResponse><ResultCode>1</ResultCode><Invoices><Invoice><Number>4529</Number></Invoice></Invoices></FolderOperationResponse></s:Body></s:Envelope>`
        );
      }
    );
    const hotel = body.slice(body.indexOf("<InvoiceLine>"), body.indexOf("</InvoiceLine>"));
    const order = ["<ActivityId>7", "<Label>Hôtel", "<MarginUnit>-50.5", "<NetPriceTotal>1200", "<NetPriceUnit>1200", "<Quantity>1", "<Type>Standard"].map(
      (needle) => hotel.indexOf(needle)
    );
    assert.equal(hotel.includes("<Note>"), false);
    assert.ok(order.every((index) => index >= 0), hotel);
    assert.deepEqual(order, [...order].sort((left, right) => left - right));
    assert.equal(hotel.includes("<CommissionNetTotal>"), false);
    assert.equal(hotel.includes("<CommissionTotal>"), false);
    const flight = body.slice(body.lastIndexOf("<InvoiceLine>"));
    assert.equal(flight.includes("<MarginUnit>"), false);
    assert.equal(flight.includes("<Note>"), false);
    assert.ok(
      flight.includes("<ActivityId>2</ActivityId><CommissionNetTotal>1</CommissionNetTotal><CommissionTotal>1</CommissionTotal><Label>Vol</Label>"),
      flight
    );
    assert.equal(flight.includes("CommissionId"), false);
  });

  it("pose un ProviderId sur chaque ligne, le défaut d’environnement avant l’agence", () => {
    const provider = "ba3e9d2d-c2a5-4872-b5d2-99e74b483831";
    const supplier = "11111111-2222-4333-8444-555555555555";
    delete process.env.VERCEL_ENV;
    delete process.env.MB3M_PROVIDER_ID;
    const bare = linesXml("InvoiceLine", [{ label: "Hôtel", quantity: 1, netPriceUnit: 81, netPriceTotal: 81, activityId: 7 }]);
    assert.equal(bare.includes("<ProviderId>"), false);
    const fromAgency = linesXml(
      "InvoiceLine",
      [
        { label: "Frais d’agence", quantity: 1, netPriceUnit: 25, netPriceTotal: 25, providerRole: "agency", type: "Custom", customType: { complementary: "401", lineType: 4 } },
        { label: "Vol", quantity: 1, netPriceUnit: 0.01, netPriceTotal: 0.01, activityId: 2, providerId: supplier, note: "Fournisseur : AIR FRANCE" },
      ],
      provider
    );
    assert.equal(fromAgency.match(/<ProviderId>/g)?.length, 2);
    assert.ok(fromAgency.includes(`<ProviderId>${provider}</ProviderId>`));
    assert.ok(fromAgency.includes(`<ProviderId>${supplier}</ProviderId>`));
    assert.equal(fromAgency.includes("<MarginUnit>"), false);
    process.env.MB3M_PROVIDER_ID = supplier;
    assert.equal(mb3mDefaultProviderId(), supplier);
    const fromEnv = linesXml(
      "InvoiceLine",
      [{ label: "Hôtel", quantity: 1, netPriceUnit: 81, netPriceTotal: 81, activityId: 7, providerId: provider }],
      "22222222-2222-4222-8222-222222222222"
    );
    assert.ok(fromEnv.includes(`<ProviderId>${provider}</ProviderId>`));
    assert.equal(fromEnv.includes(supplier), false);
    process.env.VERCEL_ENV = "preview";
    process.env.MB3M_PROD_PROVIDER_ID = provider;
    assert.equal(mb3mDefaultProviderId(), supplier);
    process.env.VERCEL_ENV = "production";
    delete process.env.MB3M_PROVIDER_ID;
    assert.equal(mb3mDefaultProviderId(), provider);
  });

  it("garde l’activité du fichier, la marge, et n’écrit une commission que si CommissionId est posé", () => {
    const base = { quantity: 1, netPriceUnit: 400, netPriceTotal: 400 };
    for (const activityId of [2, 5, 9, 27, 34, 1001] as const) {
      const sent = activityId === 9 ? 22 : activityId;
      assert.equal(mb3mPrestationActivityId(activityId), sent);
      const air = linesXml("InvoiceLine", [{ ...base, label: "Vol", activityId, providerId: "94e825e1-0538-475b-9a85-1e2f01f045c5" }]);
      if (activityId === 5) {
        assert.ok(air.includes("<ActivityId>5</ActivityId><CommissionNetTotal>1</CommissionNetTotal><CommissionTotal>1</CommissionTotal><Label>Vol</Label>"), air);
        assert.equal(air.includes("CommissionId"), false);
      } else if (activityId === 9) {
        assert.ok(air.includes(`<ActivityId>22</ActivityId><Label>Vol</Label>`), air);
        assert.equal(air.includes(`<ActivityId>${activityId}</ActivityId>`), false);
        assert.equal(air.includes("Commission"), false);
      } else if (activityId === 34) {
        assert.ok(air.includes("<ActivityId>34</ActivityId><Label>Vol</Label>"), air);
        assert.equal(air.includes("Commission"), false);
      } else {
        assert.ok(
          air.includes(
            `<ActivityId>${activityId}</ActivityId><CommissionNetTotal>1</CommissionNetTotal><CommissionTotal>1</CommissionTotal><Label>Vol</Label>`
          ),
          air
        );
        assert.equal(air.includes("CommissionId"), false);
      }
    }
    assert.equal(mb3mPrestationActivityId(7), 7);
    assert.throws(() => mb3mPrestationActivityId(14), /frais généraux/i);
    const priced = linesXml("InvoiceLine", [
      { ...base, label: "Hôtel", activityId: 7, marginUnit: 12.5, refPiece: "3569AJ70546" },
    ]);
    const pricedAt = [
      "<ActivityId>7",
      "<Label>Hôtel",
      "<MarginUnit>12.5",
      "<NetPriceTotal>400",
      "<NetPriceUnit>400",
      "<Quantity>1",
      "<RefPiece>3569AJ70546",
      "<Type>Standard",
    ].map((needle) => priced.indexOf(needle));
    assert.ok(pricedAt.every((index) => index >= 0), priced);
    assert.deepEqual(pricedAt, [...pricedAt].sort((left, right) => left - right));
    assert.equal(priced.includes("Commission"), false);
    const ready = linesXml("InvoiceLine", [{ ...base, label: "Vol", activityId: 2, commissionId: 1 }]);
    assert.ok(
      ready.includes("<ActivityId>2</ActivityId><CommissionNetTotal>1</CommissionNetTotal><CommissionTotal>1</CommissionTotal><Label>Vol</Label>"),
      ready
    );
    assert.equal(ready.includes("CommissionId"), false);
    const credit = linesXml("CreditNoteLine", [{ ...base, label: "Avoir vol", activityId: 2 }]);
    assert.ok(
      credit.includes(
        "<CreditNoteLine><ActivityId>2</ActivityId><CommissionNetTotal>1</CommissionNetTotal><CommissionTotal>1</CommissionTotal><Label>Avoir vol</Label>"
      )
    );
    assert.equal(credit.includes("CommissionId"), false);
  });

  it("le train part en 5 avec 1 €, le maritime en 22, quel que soit le drapeau vol", () => {
    const previous = process.env.MB3M_FLIGHT_EURO_COMMISSION;
    const piece = (activityId: number, label: string) =>
      linesXml("InvoiceLine", [{ label, quantity: 1, netPriceUnit: 362, netPriceTotal: 362, marginUnit: 0, activityId }]);
    try {
      for (const flag of ["0", "1"] as const) {
        process.env.MB3M_FLIGHT_EURO_COMMISSION = flag;
        assert.equal(mb3mPrestationActivityId(5), 5);
        assert.equal(mb3mPrestationActivityId(9), 22);
        assert.equal(mb3mPrestationActivityId(2), 2);
        assert.equal(mb3mPrestationActivityId(1001), 1001);
        assert.equal(mb3mPrestationActivityId(27), 27);
        assert.equal(mb3mPrestationActivityId(22), 22);
        const trainXml = piece(5, "Train");
        assert.ok(trainXml.includes("<ActivityId>5</ActivityId><CommissionNetTotal>1</CommissionNetTotal><CommissionTotal>1</CommissionTotal><Label>Train</Label>"), trainXml);
        assert.equal(trainXml.includes("CommissionId"), false);
        const seaXml = piece(9, "Maritime");
        assert.ok(seaXml.includes("<ActivityId>22</ActivityId><Label>Maritime</Label>"), seaXml);
        assert.equal(seaXml.includes("<ActivityId>9</ActivityId>"), false);
        assert.equal(seaXml.includes("Commission"), false);
        const flight = piece(2, "Vol");
        assert.ok(flight.includes("<ActivityId>2</ActivityId>"), flight);
        assert.equal(flight.includes("<ActivityId>22</ActivityId>"), false);
        if (flag === "0") {
          assert.equal(flight.includes("Commission"), false);
        } else {
          assert.ok(
            flight.includes(
              "<ActivityId>2</ActivityId><CommissionNetTotal>1</CommissionNetTotal><CommissionTotal>1</CommissionTotal><Label>Vol</Label>"
            ),
            flight
          );
          assert.equal(flight.includes("CommissionId"), false);
        }
        const forced = piece(22, "Divers");
        assert.ok(forced.includes("<ActivityId>22</ActivityId><Label>Divers</Label>"), forced);
        assert.equal(forced.includes("Commission"), false);
      }
    } finally {
      if (previous === undefined) delete process.env.MB3M_FLIGHT_EURO_COMMISSION;
      else process.env.MB3M_FLIGHT_EURO_COMMISSION = previous;
    }
  });

  it("le train part en 22, le vol garde la commission de 1 €, le net et la marge restent", async () => {
    process.env.VERCEL_ENV = "production";
    const train = "11111111-1111-4111-8111-111111111111";
    const fee = "22222222-2222-4222-8222-222222222222";
    const booking = "33333333-3333-4333-8333-333333333333";
    const account = mb3mDossierLines(
      [
        {
          id: "tx-train",
          direction: "debit",
          status: "posted",
          currency: "EUR",
          amount: 362,
          label: "Train · Paris Est · Strasbourg",
          external_id: `booking:${booking}:item:${train}`,
          booking_id: booking,
        },
        {
          id: "tx-flight",
          direction: "debit",
          status: "posted",
          currency: "EUR",
          amount: 1198.44,
          label: "Vol · Air France",
          external_id: `booking:${booking}:item:${fee}`,
          booking_id: booking,
        },
      ],
      [
        { id: train, kind: "rail" },
        { id: fee, kind: "flight" },
      ],
      new Map([["tx-flight", { margin: 1000.44, suppliers: ["AIR FRANCE"] }]])
    );
    assert.deepEqual(
      account.map((line) => [line.transactionId, line.activityId]),
      [
        ["tx-flight", 2],
        ["tx-train", 5],
      ]
    );
    const issued = account.map(mb3mInvoiceLine);
    const flight = issued.find((line) => line.label.includes("Air France"));
    const trainLine = issued.find((line) => line.label.includes("Strasbourg"));
    assert.equal(flight?.activityId, 2);
    assert.equal(flight?.netPriceUnit, 198);
    assert.equal(flight?.marginUnit, 1000.44);
    assert.equal(Math.round(((flight?.netPriceUnit || 0) + (flight?.marginUnit || 0)) * 100) / 100, 1198.44);
    assert.equal(trainLine?.activityId, 5);
    assert.equal(trainLine?.netPriceUnit, 362);
    assert.equal(trainLine?.marginUnit ?? null, null);
    assert.equal(Math.round(((trainLine?.netPriceUnit || 0) + (trainLine?.marginUnit || 0)) * 100) / 100, 362);
    assert.equal(issued.every((line) => line.commissionId == null), true);
    const xml = linesXml("InvoiceLine", issued);
    assert.ok(xml.includes("<CommissionNetTotal>1</CommissionNetTotal><CommissionTotal>1</CommissionTotal>"));
    assert.equal(xml.includes("CommissionId"), false);
    assert.ok(xml.includes("<ActivityId>2</ActivityId><CommissionNetTotal>1</CommissionNetTotal>"));
    assert.ok(xml.includes("<ActivityId>5</ActivityId><CommissionNetTotal>1</CommissionNetTotal>"));
    assert.equal(xml.includes("<ActivityId>22</ActivityId>"), false);
    assert.ok(xml.includes("<NetPriceTotal>198</NetPriceTotal>"));
    assert.ok(xml.includes("<MarginUnit>1000.44</MarginUnit>"));
    arm();
    process.env.MB3M_ALLOW_CREDIT_NOTE = "true";
    let invoiceBody = "";
    let creditBody = "";
    const ok = (number: string, kind: "Invoice" | "CreditNote") =>
      new Response(
        `<FolderOperationResponse><ResultCode>1</ResultCode>${
          kind === "Invoice"
            ? `<Invoices><Invoice><Number>${number}</Number></Invoice></Invoices>`
            : `<CreditNotes><CreditNote><Number>${number}</Number></CreditNote></CreditNotes>`
        }</FolderOperationResponse>`
      );
    await mb3mAddInvoice(
      {
        folderId: "22-0000025",
        customerUid: "ac53a900-3ab4-4e41-bfce-0af005dfde72",
        title: "Sonde",
        lines: issued,
      },
      async (_url, init) => {
        invoiceBody = String(init?.body);
        return ok("4542", "Invoice");
      }
    );
    await mb3mAddCreditNote(
      {
        folderId: "22-0000025",
        customerUid: "ac53a900-3ab4-4e41-bfce-0af005dfde72",
        folderTitle: "Sonde",
        folderType: "Prestation",
        dateStart: "2026-11-01",
        dateEnd: "2026-11-08",
        title: "Avoir",
        lines: issued,
      },
      async (_url, init) => {
        creditBody = String(init?.body);
        return ok("4543", "CreditNote");
      }
    );
    for (const body of [invoiceBody, creditBody]) {
      assert.ok(body.includes("<CommissionNetTotal>1</CommissionNetTotal><CommissionTotal>1</CommissionTotal>"), body);
      assert.equal(body.includes("CommissionId"), false);
      assert.ok(body.includes("<ActivityId>2</ActivityId>"));
      assert.ok(body.includes("<ActivityId>5</ActivityId>"));
      assert.equal(body.includes("<ActivityId>22</ActivityId>"), false);
      assert.ok(body.includes("<NetPriceTotal>198</NetPriceTotal>"));
      assert.ok(body.includes("<MarginUnit>1000.44</MarginUnit>"));
      const close = body.includes("</InvoiceLine>") ? "</InvoiceLine>" : "</CreditNoteLine>";
      const trainAt = body.indexOf("<ActivityId>5</ActivityId>");
      const trainLine = body.slice(trainAt, body.indexOf(close, trainAt) + close.length);
      assert.ok(trainLine.includes("<CommissionNetTotal>1</CommissionNetTotal>"), trainLine);
    }
    const lowCost = linesXml("InvoiceLine", [
      { label: "Low cost", quantity: 1, netPriceUnit: 80, netPriceTotal: 80, activityId: 27 },
    ]);
    assert.ok(
      lowCost.includes("<ActivityId>27</ActivityId><CommissionNetTotal>1</CommissionNetTotal><CommissionTotal>1</CommissionTotal><Label>Low cost</Label>")
    );
    assert.equal(lowCost.includes("CommissionId"), false);
  });

  it("crée un avoir sur le dossier déjà ouvert", async () => {
    arm();
    process.env.MB3M_ALLOW_CREDIT_NOTE = "true";
    let body = "";
    let action = "";
    const note = await mb3mAddCreditNote(
      {
        folderId: "22-0000025",
        customerUid: "ac53a900-3ab4-4e41-bfce-0af005dfde72",
        folderTitle: "Sonde Prestation",
        folderType: "Prestation",
        dateStart: "2026-11-01",
        dateEnd: "2026-11-08",
        title: "Avoir sonde",
        lines: [{ label: "Avoir hôtel", quantity: 1, netPriceUnit: 10, netPriceTotal: 10, activityId: 3 }],
      },
      async (_url, init) => {
        body = String(init?.body);
        action = String(new Headers(init?.headers).get("SOAPAction"));
        return new Response(
          `<s:Envelope><s:Body><FolderOperationResponse><ResultCode>1</ResultCode><Number>4531</Number><CreditNotes><CreditNote><Number>4539</Number></CreditNote></CreditNotes></FolderOperationResponse></s:Body></s:Envelope>`
        );
      }
    );
    assert.equal(action, '"http://schemas.mb3m.fr/Partners/IFolderService/Save"');
    assert.equal(body.includes("secret-value"), false);
    assert.ok(body.includes("<Id>22-0000025</Id>"));
    assert.ok(body.includes("<CreditNoteLine>"));
    assert.equal(note.number, "4539");
  });

  it("retrouve une fiche et la liste des agences", async () => {
    arm();
    let personBody = "";
    const found = await mb3mFindPersons({ email: "probe.travelba@example.invalid" }, async (_url, init) => {
      personBody = String(init?.body);
      return new Response(
        `<CustomerFindResponse><Customers><CustomerSummary><Uid>abc</Uid><AltName>Probe</AltName><IsCompany>false</IsCompany><Name>TRAVELBA</Name></CustomerSummary></Customers><TotalCount>1</TotalCount></CustomerFindResponse>`
      );
    });
    assert.equal(found.total, 1);
    assert.equal(found.customers[0]?.name, "TRAVELBA");
    assert.equal(personBody.includes("<IncludeCompanies>false</IncludeCompanies>"), true);
    assert.equal(personBody.includes("<IncludePersons>true</IncludePersons>"), true);
    let companyBody = "";
    const companies = await mb3mFindCompanies({ name: "BEELYNQ LLC", email: "agon@beelynq.com" }, async (_url, init) => {
      companyBody = String(init?.body);
      return new Response(
        `<CustomerFindResponse><Customers><CustomerSummary><Uid>co-1</Uid><Id>MANUAL01</Id><Name>BEELYNQ LLC</Name><Email>agon@beelynq.com</Email><IsCompany>true</IsCompany><CountryCode>RS</CountryCode><Siret>810123456</Siret></CustomerSummary></Customers><TotalCount>1</TotalCount></CustomerFindResponse>`
      );
    });
    assert.equal(companyBody.includes("<IncludeCompanies>true</IncludeCompanies>"), true);
    assert.equal(companyBody.includes("<IncludePersons>false</IncludePersons>"), true);
    assert.equal(companyBody.includes("<Name>BEELYNQ LLC</Name>"), true);
    assert.ok(companyBody.indexOf("<Email>") < companyBody.indexOf("<IncludeCompanies>"));
    assert.ok(companyBody.indexOf("<Name>") < companyBody.indexOf("<PageIndex>"));
    assert.equal(companies.companies[0]?.uid, "co-1");
    assert.equal(companies.companies[0]?.partnerId, "MANUAL01");
    assert.equal(companies.companies[0]?.siret, "810123456");
    assert.equal(companies.companies[0]?.countryCode, "RS");
    const calls: string[] = [];
    const collected = await mb3mCollectCompanies({ name: "BEELYNQ LLC", email: "agon@beelynq.com" }, async (_url, init) => {
      const body = String(init?.body);
      calls.push(body.includes("<Email>") ? "email" : "name");
      return new Response(
        `<CustomerFindResponse><CustomerSummary><Uid>co-1</Uid><Name>BEELYNQ LLC</Name><IsCompany>true</IsCompany></CustomerSummary><TotalCount>1</TotalCount></CustomerFindResponse>`
      );
    });
    assert.deepEqual(calls, ["name", "email"]);
    assert.equal(collected.length, 1);
    const names = await mb3mAgencyNames(async () => {
      return new Response(`<AgencyCollection><Agency><DisplayName>Agence 1750</DisplayName></Agency></AgencyCollection>`);
    });
    assert.deepEqual(names, ["Agence 1750"]);
  });

  it("distingue l’identifiant du dossier de celui du client", async () => {
    arm();
    const folder = await mb3mSaveFolder(
      {
        customerUid: "ac53a900-3ab4-4e41-bfce-0af005dfde72",
        title: "Sonde Travelba",
        folderType: "Production",
        dateStart: "2026-11-01",
        dateEnd: "2026-11-08",
        destinationIso: "ES",
      },
      async () =>
        new Response(
          `<FolderOperationResponse><ResultCode>1</ResultCode><CustomerIdentity><Uid>ac53a900-3ab4-4e41-bfce-0af005dfde72</Uid></CustomerIdentity><FolderType>Production</FolderType><Id>22-AAAAAAA</Id><Uid>c9ff46e3-d7f5-49db-aa1a-202610121322</Uid></FolderOperationResponse>`
        )
    );
    assert.equal(folder.id, "22-AAAAAAA");
    assert.equal(folder.uid, "c9ff46e3-d7f5-49db-aa1a-202610121322");
    assert.equal(mb3mXmlText("<Message>ok</Message>", "Message"), "ok");
  });

  it("crée une société sans y mettre le SIRET", async () => {
    arm();
    let body = "";
    const saved = await mb3mSaveCompany(
      {
        partnerId: "COMPANY0000001",
        name: "Travelba & Cie",
        commercialName: "Travelba",
        email: "compta@example.invalid",
        phoneNumber: "+33611111111",
        address: {
          name: "Travelba & Cie",
          line1: "2 rue de la Facture",
          postalCode: "75002",
          city: "Paris",
          countryCode: "FR",
        },
      },
      async (_url, init) => {
        body = String(init?.body);
        return new Response(
          `<CustomerOperationResponse><ResultCode>1</ResultCode><Id>COMPANY0000001</Id><Uid>company-uid</Uid></CustomerOperationResponse>`
        );
      }
    );
    assert.equal(saved.uid, "company-uid");
    assert.equal(mb3mCivilityFromSex("M"), "Mr");
    assert.equal(mb3mCivilityFromSex("f"), "Mme");
    assert.equal(mb3mCivilityFromSex("X"), "Unknown");
    assert.equal(mb3mCivilityFromSex(null), "Unknown");
    const companyOrder = [
      "<CommercialName>Travelba</CommercialName>",
      "<Email>compta@example.invalid</Email>",
      "<MainAddress>",
      "<Name>Travelba &amp; Cie</Name>",
      "<PhoneNumber>+33611111111</PhoneNumber>",
      "</Company><Id>COMPANY0000001</Id>",
    ].map((needle) => body.indexOf(needle));
    assert.ok(companyOrder.every((index) => index >= 0), body);
    assert.deepEqual(companyOrder, [...companyOrder].sort((left, right) => left - right));
    assert.equal(body.toLowerCase().includes("siret"), false);
    assert.equal(body.toLowerCase().includes("tva"), false);
    assert.equal(body.includes("secret-value"), false);
    let called = false;
    await assert.rejects(
      () =>
        mb3mSaveCompany(
          {
            name: "BEELYNQ LLC",
            address: {
              name: "BEELYNQ LLC",
              line1: 'Rr. "Tirana"',
              postalCode: "",
              city: "Prishtine",
              countryCode: "XK",
            },
          },
          async () => {
            called = true;
            return new Response("");
          }
        ),
      (error: unknown) => {
        assert.ok(error instanceof Mb3mError);
        assert.match(error.message, /code postal/);
        return true;
      }
    );
    assert.equal(called, false);
    assert.equal(body.toLowerCase().includes("siret"), false);
    assert.equal(body.toLowerCase().includes("tva"), false);
  });

  it("écrit l’adresse dans l’ordre du contrat quand le code postal est renseigné", async () => {
    arm();
    let full = "";
    await mb3mSaveCompany(
      {
        name: "BEELYNQ LLC",
        address: {
          name: "BEELYNQ LLC",
          line1: "1204 Marina Gate",
          line2: "Dubai Marina",
          line3: "Étage 12",
          postalCode: "00000",
          city: "Dubaï",
          countryCode: "AE",
        },
      },
      async (_url, init) => {
        full = String(init?.body);
        return new Response(
          `<CustomerOperationResponse><ResultCode>1</ResultCode><Id>BEELYNQ</Id><Uid>company-ae</Uid></CustomerOperationResponse>`
        );
      }
    );
    assert.deepEqual(mainAddressElements(full), [...MB3M_ADDRESS_ELEMENTS]);
    assert.equal(full.includes("<Line2>Dubai Marina</Line2>"), true);
    assert.equal(full.includes("<Line3>Étage 12</Line3>"), true);
    assert.ok(full.indexOf("<Line1>") < full.indexOf("<Line2>"));
    assert.ok(full.indexOf("<Line2>") < full.indexOf("<Line3>"));
    assert.ok(full.indexOf("<Line3>") < full.indexOf("<PostalCode>"));
    assert.ok(full.indexOf("<PostalCode>") < full.indexOf("<City>"));
    assert.ok(full.indexOf("<City>") < full.indexOf("<CountryCode>"));
    assert.equal(full.toLowerCase().includes("siret"), false);
    let person = "";
    await mb3mSavePerson(
      {
        firstName: "Ada",
        name: "Lovelace",
        address: {
          name: "Ada Lovelace",
          line1: "1 rue du Test",
          postalCode: "75001",
          city: "Paris",
          countryCode: "FR",
        },
      },
      async (_url, init) => {
        person = String(init?.body);
        return new Response(
          `<CustomerOperationResponse><ResultCode>1</ResultCode><Id>ADA</Id><Uid>person-uid</Uid></CustomerOperationResponse>`
        );
      }
    );
    assert.deepEqual(mainAddressElements(person), ["Name", "Line1", "PostalCode", "City", "CountryCode"]);
    assert.ok(person.indexOf("<Id>") < person.indexOf("<Person>"));
  });

  it("envoie le Kosovo en RS, société et personne", async () => {
    arm();
    assert.equal(mb3mCountryCode("XK"), "RS");
    assert.equal(mb3mCountryCode("xk"), "RS");
    assert.equal(mb3mCountryCode("FR"), "FR");
    assert.equal(mb3mCountryCode("Kosovo"), "KOSOVO");
    let company = "";
    await mb3mSaveCompany(
      {
        name: "BEELYNQ LLC",
        address: {
          name: "BEELYNQ LLC",
          line1: "Rr. Tirana",
          postalCode: "10000",
          city: "Prishtine",
          countryCode: "XK",
        },
      },
      async (_url, init) => {
        company = String(init?.body);
        return new Response(
          `<CustomerOperationResponse><ResultCode>1</ResultCode><Id>BEELYNQ</Id><Uid>company-xk</Uid></CustomerOperationResponse>`
        );
      }
    );
    assert.equal(company.includes("<CountryCode>RS</CountryCode>"), true);
    assert.equal(company.includes("<CountryCode>XK</CountryCode>"), false);
    let person = "";
    await mb3mSavePerson(
      {
        firstName: "Agon",
        name: "Hoxha",
        address: {
          name: "Agon Hoxha",
          line1: "Rr. Tirana",
          postalCode: "10000",
          city: "Prishtine",
          countryCode: "XK",
        },
      },
      async (_url, init) => {
        person = String(init?.body);
        return new Response(
          `<CustomerOperationResponse><ResultCode>1</ResultCode><Id>AGON</Id><Uid>person-xk</Uid></CustomerOperationResponse>`
        );
      }
    );
    assert.equal(person.includes("<CountryCode>RS</CountryCode>"), true);
    assert.equal(person.includes("XK"), false);
  });

  it("ne reprend une société MB3M que sur le nom exact, et départage les homonymes", () => {
    const beelynq = {
      uid: "co-1",
      name: "BEELYNQ LLC",
      altName: "",
      company: true,
      email: "agon@beelynq.com",
      countryCode: "RS",
      siret: "810123456",
      partnerId: "MANUAL01",
    };
    const other = { ...beelynq, uid: "co-2", email: "autre@example.invalid", countryCode: "FR", siret: "999" };
    assert.equal(selectMb3mCompany([beelynq], { name: "beelynq llc", email: "agon@beelynq.com", countryCode: "XK" }).status, "match");
    assert.equal(selectMb3mCompany([{ ...beelynq, name: "Béelynq LLC" }], { name: "BEELYNQ LLC" }).status, "match");
    assert.equal(
      selectMb3mCompany([{ ...beelynq, email: "autre@example.invalid" }], { name: "BEELYNQ LLC", email: "agon@beelynq.com" }).status,
      "match"
    );
    assert.equal(selectMb3mCompany([beelynq], { name: "BEELYNQ", countryCode: "RS" }).status, "none");
    assert.equal(selectMb3mCompany([{ ...beelynq, company: false }], { name: "BEELYNQ LLC" }).status, "none");
    const picked = selectMb3mCompany([beelynq, other], {
      name: "BEELYNQ LLC",
      email: "agon@beelynq.com",
      countryCode: "RS",
      registrationNumber: "810 123 456",
    });
    assert.equal(picked.status, "match");
    if (picked.status === "match") assert.equal(picked.company.uid, "co-1");
    assert.equal(
      selectMb3mCompany(
        [
          { ...beelynq, email: "", countryCode: "", siret: "" },
          { ...other, email: "", countryCode: "", siret: "" },
        ],
        { name: "BEELYNQ LLC", email: "agon@beelynq.com", countryCode: "RS" }
      ).status,
      "ambiguous"
    );
    assert.equal(
      selectMb3mCompany([beelynq, other], { name: "BEELYNQ LLC", countryCode: "RS", siret: "810123456" }).status,
      "match"
    );
  });

  it("n’envoie que le prénom et le nom des voyageurs", async () => {
    arm();
    let body = "";
    await mb3mAddInvoice(
      {
        folderId: "22-0000025",
        customerUid: "ac53a900-3ab4-4e41-bfce-0af005dfde72",
        title: "Avoriaz",
        lines: [{ label: "Avoriaz", quantity: 1, netPriceUnit: 840, netPriceTotal: 840, activityId: 3 }],
        travelers: [{ firstName: "Ada", name: "Lovelace" }],
      },
      async (_url, init) => {
        body = String(init?.body);
        return new Response(`<FolderOperationResponse><ResultCode>1</ResultCode><Invoice><Number>4531</Number><Uid>piece-uid</Uid></Invoice></FolderOperationResponse>`);
      }
    );
    assert.ok(body.indexOf("</Lines>") < body.indexOf("<Travelers>"));
    assert.ok(body.includes("<FirstName>Ada</FirstName>"));
    assert.ok(body.includes("<Name>Lovelace</Name>"));
    assert.equal(body.toLowerCase().includes("passport"), false);
    assert.equal(body.toLowerCase().includes("iban"), false);
  });

  it("accepte le PDF même quand le code de résultat vaut 0", async () => {
    arm();
    let action = "";
    let body = "";
    const pdf = Buffer.from("%PDF-1.4\nfacture").toString("base64");
    const rendered = await mb3mRenderPiece({ number: "4531" }, async (_url, init) => {
      action = String(new Headers(init?.headers).get("SOAPAction"));
      body = String(init?.body);
      return new Response(
        `<RenderResponse><ResultCode>0</ResultCode><ContentType>application/pdf</ContentType><Payload>${pdf}</Payload><SuggestedFilename>Facture.pdf</SuggestedFilename></RenderResponse>`
      );
    });
    assert.equal(action, '"http://schemas.mb3m.fr/Partners/IRenderService/Piece"');
    assert.ok(body.indexOf("<Format>Pdf</Format>") < body.indexOf("<Number>4531</Number>"));
    assert.equal(rendered.bytes.subarray(0, 4).toString("utf8"), "%PDF");
    assert.equal(rendered.contentType, "application/pdf");
    assert.throws(
      () => mb3mPdfBytes(`<RenderResponse><ResultCode>-1</ResultCode><Message>Refus</Message></RenderResponse>`),
      (error: unknown) => {
        assert.ok(error instanceof Mb3mError);
        assert.equal(error.message, "Refus");
        return true;
      }
    );
  });
});

describe("état d’une pièce MB3M", () => {
  it("distingue une facture émise d’une facture seulement numérotée", () => {
    assert.equal(
      mb3mPieceState(`<Piece><Number>4540</Number><Amount>1</Amount><TotalCount>1</TotalCount></Piece>`),
      "open"
    );
    assert.equal(
      mb3mPieceState(
        `<Piece><Number>4531</Number><DatePrint>2026-10-12T11:59:25.08+00:00</DatePrint><TotalCount>1</TotalCount></Piece>`
      ),
      "printed"
    );
    assert.equal(mb3mPieceState(`<FolderFindPiecesResult><TotalCount>0</TotalCount></FolderFindPiecesResult>`), "missing");
    assert.equal(
      mb3mPieceState(
        `<FindAllPiecesResponse><TotalCount>1</TotalCount><Piece><Identity><Number>2291</Number></Identity><Cancelled>true</Cancelled></Piece></FindAllPiecesResponse>`,
        "2291"
      ),
      "missing"
    );
    assert.equal(
      mb3mPieceState(
        `<Piece><Number>2292</Number><IsPayment>true</IsPayment><IsCanceled>true</IsCanceled></Piece>`,
        "2292"
      ),
      "missing"
    );
  });
});

describe("règlements MB3M", () => {
  it("choisit le PaymentMode du schéma Partners", () => {
    const emitted = [
      mb3mPaymentAccount("revolut", "Virement"),
      mb3mPaymentAccount("manual", "Virement Qonto"),
      mb3mPaymentAccount("stripe", "Paiement en ligne"),
      mb3mPaymentAccount("manual", "Carte physique"),
      mb3mPaymentAccount("manual", "Chèque"),
      mb3mPaymentAccount("manual", "Espèces"),
      mb3mPaymentAccount("manual", "Prélèvement SEPA"),
      mb3mPaymentAccount("manual", "Ordre de prélèvement"),
      mb3mPaymentAccount("pliant", "Carte virtuelle Pliant"),
      mb3mPaymentAccount("pliant", "Carte virtuelle Pliant", 12),
      mb3mPaymentAccount(null, null),
      mb3mPaymentAccount("manual", "libellé inconnu"),
    ];
    assert.deepEqual([...MB3M_PAYMENT_MODES], [
      "None",
      "BankTransfer",
      "BankOrder",
      "OnlinePaymentCard",
      "PaymentCard",
      "Check",
      "Cash",
      "Custom",
    ]);
    for (const account of emitted) {
      assert.equal(MB3M_PAYMENT_MODES.includes(account.mode), true);
    }
    for (const rejected of ["Virement", "Carte", "CreditCard", "Cheque", "Unknown", "DirectDebit", "Other"]) {
      assert.equal((MB3M_PAYMENT_MODES as readonly string[]).includes(rejected), false);
    }
    assert.equal(emitted[0]?.mode, "BankTransfer");
    assert.equal(emitted[0]?.bank, "REVOLUT");
    assert.equal(emitted[1]?.mode, "BankTransfer");
    assert.equal(emitted[1]?.bank, "QONTO");
    assert.equal(emitted[2]?.mode, "PaymentCard");
    assert.equal(mb3mPaymentAccount("stripe", "Règlement Particulier · Apple Pay").mode, "PaymentCard");
    assert.equal(mb3mPaymentAccount("stripe", "Apple Pay").bank, "STRIPE");
    assert.equal(emitted[3]?.mode, "PaymentCard");
    assert.equal(emitted[4]?.mode, "Check");
    assert.equal(emitted[5]?.mode, "Cash");
    assert.equal(emitted[6]?.mode, "BankOrder");
    assert.equal(emitted[7]?.mode, "BankOrder");
    assert.equal(emitted[8]?.mode, "PaymentCard");
    assert.equal(emitted[8]?.customModeId, null);
    assert.equal(emitted[9]?.mode, "Custom");
    assert.equal(emitted[9]?.customModeId, 12);
    assert.equal(emitted[10]?.mode, "None");
    assert.match(emitted[10]?.warning || "", /None/);
    assert.equal(emitted[11]?.mode, "None");
    assert.match(emitted[11]?.warning || "", /non reconnu/);
    assert.equal(mb3mPaymentReference("0173733f-95a6-4115-8e49-e81cb3e875c5"), "CRM 0173733f-95a6-4115-8e49-e81cb3e875c5");
  });

  it("envoie SavePayment avec le client, puis WriteMatching, dans l’ordre du schéma", async () => {
    arm();
    mb3mResetBankAccountCache();
    const bodies: { action: string; body: string }[] = [];
    const fetchImpl = async (_url: RequestInfo | URL, init?: RequestInit) => {
      const action = String(new Headers(init?.headers).get("SOAPAction"));
      if (action.includes("GetBankAccounts")) {
        return new Response(
          `<GetBankAccountsResponse><GetBankAccountsResult><BankAccount><Uid>e02187e1-00e0-4a31-a3f2-bd21eadcd731</Uid><Name>REVOLUT</Name></BankAccount><BankAccount><Uid>b1c53247-dedd-4554-88dc-34bfe2c38193</Uid><Name>PLIANT</Name></BankAccount></GetBankAccountsResult></GetBankAccountsResponse>`
        );
      }
      bodies.push({ action, body: String(init?.body) });
      const number = action.includes("SavePayment") ? "2154" : "900";
      return new Response(
        `<FolderOperationResponse><ResultCode>1</ResultCode><Result><Payment><Number>${number}</Number><Id>${number}</Id></Payment></Result></FolderOperationResponse>`
      );
    };
    const saved = await mb3mSavePayment(
      {
        folderId: "01-0002007",
        amount: 2639.96,
        date: "2026-10-30",
        reference: "CRM 0173733f-95a6-4115-8e49-e81cb3e875c5",
        bank: "REVOLUT",
        mode: "BankTransfer",
        customerUid: "fb3e41d2-6be4-4998-aef4-851839cc48f3",
        customerKind: "company",
      },
      fetchImpl
    );
    const matched = await mb3mWriteMatching(
      { paymentNumber: saved.number, invoiceNumber: "2152", amount: 2274.96 },
      fetchImpl
    );
    assert.equal(saved.number, "2154");
    assert.equal(matched.id, "900");
    assert.equal(bodies[0]?.action, '"http://schemas.mb3m.fr/Partners/IFolderService/SavePayment"');
    const identity = mb3mCustomerIdentityXml("fb3e41d2-6be4-4998-aef4-851839cc48f3");
    assert.equal(identity, "<CustomerIdentity><Uid>fb3e41d2-6be4-4998-aef4-851839cc48f3</Uid></CustomerIdentity>");
    const request = (bodies[0]?.body || "").match(/<FolderSavePaymentRequest[\s\S]*<\/FolderSavePaymentRequest>/)?.[0];
    assert.equal(
      request,
      `<FolderSavePaymentRequest xmlns="http://schemas.mb3m.fr/Partners" xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><FolderId>01-0002007</FolderId><Payment><CreationDate>2026-10-30T00:00:00</CreationDate>${identity}<Amount>2639.96</Amount><Mode>BankTransfer</Mode><RefNumber>CRM 0173733f-95a6-4115-8e49-e81cb3e875c5</RefNumber><BankAccountId>e02187e1-00e0-4a31-a3f2-bd21eadcd731</BankAccountId></Payment></FolderSavePaymentRequest>`
    );
    assert.equal(request?.includes("<Customer>"), false);
    assert.equal(request?.includes("<Company>"), false);
    assert.equal(request?.includes("<Person>"), false);
    assert.equal(bodies[1]?.action, '"http://schemas.mb3m.fr/Partners/IPieceService/WriteMatching"');
    assert.ok((bodies[1]?.body || "").includes("<PieceMatchingRequest"));
    const matchOrder = ["<Source><Number>2154</Number></Source>", "<Target><Number>2152</Number></Target>", "<Amount>2274.96</Amount>"].map(
      (needle) => (bodies[1]?.body || "").indexOf(needle)
    );
    assert.ok(matchOrder.every((index) => index >= 0));
    assert.deepEqual(matchOrder, [...matchOrder].sort((left, right) => left - right));
  });

  it("SavePayment : sans client, rien ne part ; un Uid de dossier n’entre pas dans FolderId", async () => {
    arm();
    mb3mResetBankAccountCache();
    const calls: string[] = [];
    const fetchImpl = async (_url: RequestInfo | URL, init?: RequestInit) => {
      const action = String(new Headers(init?.headers).get("SOAPAction"));
      calls.push(action);
      if (action.includes("GetBankAccounts")) {
        return new Response(`<GetBankAccountsResponse><GetBankAccountsResult></GetBankAccountsResult></GetBankAccountsResponse>`);
      }
      calls.push(String(init?.body));
      return new Response(`<FolderOperationResponse><ResultCode>1</ResultCode><Result><Payment><Number>77</Number></Payment></Result></FolderOperationResponse>`);
    };
    const base = { amount: 10, date: "2026-11-17", reference: "CRM x", bank: "REVOLUT", mode: "BankTransfer" as const, customerKind: "person" as const };
    await assert.rejects(
      () => mb3mSavePayment({ ...base, folderId: "01-1", customerUid: "" }, fetchImpl),
      (error: unknown) => error instanceof Mb3mError && /client/.test(error.message)
    );
    assert.deepEqual(calls, []);
    const folderUid = "1f0c002c-615e-422b-aff6-202611161249";
    const identity = mb3mCustomerIdentityXml("c-uid");
    assert.equal(identity, "<CustomerIdentity><Uid>c-uid</Uid></CustomerIdentity>");
    await mb3mSavePayment({ ...base, folderId: "", customerUid: "c-uid" }, fetchImpl);
    const emptyFolder = calls.join(" ");
    assert.ok(emptyFolder.includes(identity));
    assert.equal(emptyFolder.includes("<Customer>"), false);
    assert.doesNotMatch(emptyFolder, /<Person>/);
    assert.doesNotMatch(emptyFolder, /<Company>/);
    assert.doesNotMatch(emptyFolder, /<FolderId>/);
    assert.doesNotMatch(emptyFolder, new RegExp(folderUid));
    assert.doesNotMatch(emptyFolder, /BankAccountId/);
    calls.length = 0;
    await mb3mSavePayment({ ...base, folderId: "01-1", customerUid: "c-uid", customerKind: null }, fetchImpl);
    const unknownKind = calls.join(" ");
    assert.ok(unknownKind.includes(identity));
    assert.equal(unknownKind.includes("<Customer>"), false);
    assert.match(unknownKind, /<FolderId>01-1<\/FolderId>/);
    calls.length = 0;
    await mb3mSavePayment({ ...base, folderId: "01-0002007", customerUid: "c-uid" }, fetchImpl);
    const withId = calls.join(" ");
    assert.match(withId, /<FolderId>01-0002007<\/FolderId>/);
    assert.doesNotMatch(withId, new RegExp(folderUid));
    assert.ok(withId.includes(identity));
    assert.equal(withId.includes("<Customer>"), false);
  });

  it("SavePayment : client existant envoie CustomerIdentity, sans Customer, même si le type est inconnu", async () => {
    arm();
    mb3mResetBankAccountCache();
    const calls: string[] = [];
    const fetchImpl = async (_url: RequestInfo | URL, init?: RequestInit) => {
      calls.push(String(init?.body || ""));
      return new Response(
        `<FolderOperationResponse><ResultCode>1</ResultCode><Result><Payment><Number>2204</Number></Payment></Result></FolderOperationResponse>`
      );
    };
    const base = {
      folderId: "01-0002007",
      amount: 2767.61,
      date: "2026-11-17",
      reference: "CRM beelynq",
      bank: "REVOLUT",
      mode: "BankTransfer",
      bankAccountUid: "bank-uid",
    };
    const companyUid = "fb3e41d2-6be4-4998-aef4-851839cc48f3";
    const company = mb3mCustomerIdentityXml(companyUid);
    assert.equal(company, `<CustomerIdentity><Uid>${companyUid}</Uid></CustomerIdentity>`);
    await mb3mSavePayment({ ...base, customerUid: companyUid, customerKind: "company" }, fetchImpl);
    assert.ok(calls[0]?.includes(company));
    assert.equal(calls[0]?.includes("<Customer>"), false);
    assert.equal(calls[0]?.includes("<Company>"), false);
    assert.equal(calls[0]?.includes("<Person>"), false);
    calls.length = 0;
    await mb3mSavePayment({ ...base, customerUid: "person-uid", customerKind: "person" }, fetchImpl);
    const person = mb3mCustomerIdentityXml("person-uid");
    assert.equal(person, "<CustomerIdentity><Uid>person-uid</Uid></CustomerIdentity>");
    assert.ok(calls[0]?.includes(person));
    assert.equal(calls[0]?.includes("<Customer>"), false);
    assert.equal(calls[0]?.includes("<Company>"), false);
    calls.length = 0;
    await mb3mSavePayment({ ...base, customerUid: companyUid }, fetchImpl);
    assert.ok(calls[0]?.includes(company));
    assert.equal(calls[0]?.includes("<Customer>"), false);
    assert.equal(calls.length > 0, true);
  });

  it("lit les règlements déjà saisis pour ce client", async () => {
    arm();
    const rows = await mb3mFindCustomerPayments("customer-uid", async (_url, init) => {
      const body = String(init?.body);
      const query = body.slice(body.indexOf("<FolderFindPiecesQuery"), body.indexOf("</FolderFindPiecesQuery>") + "</FolderFindPiecesQuery>".length);
      assert.equal(
        query,
        `<FolderFindPiecesQuery xmlns="http://schemas.mb3m.fr/Partners"><Customer><Uid>customer-uid</Uid></Customer><IncludeInvoices>true</IncludeInvoices><IncludePayments>true</IncludePayments><PageIndex>0</PageIndex><PageSize>50</PageSize></FolderFindPiecesQuery>`
      );
      assert.equal(body.includes("FindPayments"), false);
      assert.equal(body.includes("CustomerIdentity"), false);
      assert.equal(new Headers(init?.headers).get("SOAPAction"), '"http://schemas.mb3m.fr/Partners/IFolderService/FindAllPieces"');
      return new Response(
        `<FindAllPiecesResponse><ResultCode>1</ResultCode><Payment><Number>2153</Number><Amount>2639.96</Amount><Date>2026-10-30T00:00:00</Date><Reference>Saisi à la main</Reference><PieceNumber>2152</PieceNumber></Payment><Payment><Number></Number><Amount>1</Amount><Date>2026-01-01</Date></Payment></FindAllPiecesResponse>`
      );
    });
    assert.deepEqual(rows, [
      {
        number: "2153",
        reference: "Saisi à la main",
        amount: 2639.96,
        date: "2026-10-30",
        folderId: null,
        invoiceNumber: "2152",
        unmatched: 0,
      },
    ]);
  });

  it("lit le reste à lettrer d’un règlement déjà partiellement pointé", async () => {
    arm();
    const rows = await mb3mFindCustomerPayments("customer-uid", async () => {
      return new Response(
        `<FindAllPiecesResponse xmlns:a="http://schemas.mb3m.fr/Partners"><ResultCode>1</ResultCode><a:Payment><a:Number>2149</a:Number><a:Amount>5330.29</a:Amount><a:Date>2026-10-15T00:00:00</a:Date><a:Reference>OZB</a:Reference><a:PieceNumber>2148</a:PieceNumber><a:UnmatchedAmount>561.19</a:UnmatchedAmount></a:Payment></FindAllPiecesResponse>`
      );
    });
    assert.equal(rows[0]?.number, "2149");
    assert.equal(rows[0]?.amount, 5330.29);
    assert.equal(rows[0]?.unmatched, 561.19);
  });

  it("lit le reste 561,19 € d’une pièce de règlement déjà partiellement lettrée", async () => {
    arm();
    const pages: string[] = [];
    const rows = await mb3mFindCustomerPayments(
      "customer-uid",
      async (_url, init) => {
        const body = String(init?.body);
        assert.equal(body.includes("FindPayments"), false);
        assert.equal(body.includes("IncludePayments"), true);
        const index = body.match(/<PageIndex>(\d+)<\/PageIndex>/)?.[1] || "";
        pages.push(index);
        if (index === "0") {
          return new Response(
            `<FindAllPiecesResponse><ResultCode>1</ResultCode><TotalCount>2</TotalCount><Piece><Number>2157</Number><Type>Invoice</Type><Amount>561.19</Amount><Date>2026-11-03T00:00:00</Date><Payment><Number>1</Number><Amount>4769.10</Amount><Date>2026-10-15T00:00:00</Date><PieceNumber>2148</PieceNumber></Payment></Piece></FindAllPiecesResponse>`
          );
        }
        return new Response(
          `<FindAllPiecesResponse><ResultCode>1</ResultCode><TotalCount>2</TotalCount><Piece><Customer><Uid>92c5a491-b764-4c07-9a08-ebf0e56a21a4</Uid><Number>999</Number></Customer><Identity><Number>2149</Number><Uid>pay-2149</Uid></Identity><Type>Payment</Type><Amount>5330.29</Amount><Date>2026-10-15T00:00:00</Date><Reference>OZB</Reference><Matchings><Matching><Amount>4769.10</Amount><PieceNumber>2148</PieceNumber><UnmatchedAmount>0</UnmatchedAmount></Matching></Matchings><UnmatchedAmount>561.19</UnmatchedAmount></Piece></FindAllPiecesResponse>`
        );
      },
      1
    );
    assert.deepEqual(pages, ["0", "1"]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.number, "2149");
    assert.equal(rows[0]?.amount, 5330.29);
    assert.equal(rows[0]?.date, "2026-10-15");
    assert.equal(rows[0]?.unmatched, 561.19);
  });

  it("calcule le reste quand la pièce n’a que les lettrages", async () => {
    arm();
    const rows = await mb3mFindCustomerPayments("customer-uid", async () => {
      return new Response(
        `<FindAllPiecesResponse><ResultCode>1</ResultCode><PieceSummary><Number>2149</Number><PieceType>Reglement</PieceType><Amount>5330.29</Amount><Date>2026-10-15T00:00:00</Date><Matchings><Matching><Amount>4769.10</Amount><PieceNumber>2148</PieceNumber></Matching></Matchings></PieceSummary></FindAllPiecesResponse>`
      );
    });
    assert.equal(rows[0]?.number, "2149");
    assert.equal(rows[0]?.unmatched, 561.19);
  });

  it("lit un règlement de la vraie réponse FindAllPieces (IsPayment, Balance, Identity)", async () => {
    arm();
    const xml = `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><FolderFindPiecesResult xmlns="http://schemas.mb3m.fr/Partners" xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><Pieces><Piece><Amount>2767.6100</Amount><Balance>2767.6100</Balance><Customer><Uid>fb3e41d2-6be4-4998-aef4-851839cc48f3</Uid><Name>BEELYNQ LLC</Name></Customer><DateCreation>2026-11-17T00:00:00</DateCreation><Folder><Id i:nil="true"/><Uid>1f0c002c-615e-422b-aff6-202611161249</Uid></Folder><Identity><Number>2218</Number><Uid>31be0700-573c-4d21-b6c8-202611171333</Uid></Identity><IsPayment>true</IsPayment><RefCommand/></Piece><Piece><Amount>2767.6100</Amount><Balance>0.0000</Balance><Customer><Uid>fb3e41d2-6be4-4998-aef4-851839cc48f3</Uid></Customer><DatePrint>2026-11-16T12:27:51.28+00:00</DatePrint><Identity><Number>2203</Number><Uid>a1dce7bf-7e4e-4431-8332-202611161316</Uid></Identity><IsPayment>false</IsPayment><RefCommand>TB-2026-0159</RefCommand></Piece></Pieces><TotalCount>2</TotalCount></FolderFindPiecesResult></s:Body></s:Envelope>`;
    const rows = await mb3mFindCustomerPayments("fb3e41d2-6be4-4998-aef4-851839cc48f3", async () => new Response(xml));
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.number, "2218");
    assert.equal(rows[0]?.amount, 2767.61);
    assert.equal(rows[0]?.unmatched, 2767.61);
    assert.equal(rows[0]?.date, "2026-11-17");
  });

  it("relit un règlement par son numéro, solde compris, sans écriture", async () => {
    arm();
    const actions: string[] = [];
    const payment = await mb3mReadPayment("2289", async (_url, init) => {
      const action = String(new Headers(init?.headers).get("SOAPAction"));
      actions.push(action);
      const body = String(init?.body || "");
      assert.match(body, /<Number>2289<\/Number>/);
      assert.equal(body.includes("SavePayment"), false);
      assert.equal(body.includes("WriteMatching"), false);
      return new Response(
        `<FindAllPiecesResponse><ResultCode>1</ResultCode><Piece><Amount>2339.59</Amount><Balance>1899.17</Balance><Identity><Number>2291</Number></Identity><IsPayment>false</IsPayment><Cancelled>false</Cancelled></Piece><Piece><Amount>1886.67</Amount><Balance>1886.67</Balance><DateCreation>2026-10-06T00:00:00</DateCreation><Folder><Id>01-0002027</Id></Folder><Identity><Number>2289</Number></Identity><IsPayment>true</IsPayment><RefCommand>CRM credit</RefCommand></Piece><Piece><Amount>1886.67</Amount><Balance>0</Balance><Identity><Number>2288</Number></Identity><IsPayment>false</IsPayment><Cancelled>true</Cancelled></Piece></FindAllPiecesResponse>`
      );
    });
    assert.equal(payment?.number, "2289");
    assert.equal(payment?.amount, 1886.67);
    assert.equal(payment?.unmatched, 1886.67);
    assert.equal(payment?.date, "2026-10-06");
    assert.equal(payment?.folderId, "01-0002027");
    assert.equal(actions.every((action) => action.includes("FindAllPieces")), true);
    assert.equal(await mb3mReadPayment("pas-un-numero", async () => new Response("")), null);
  });

  it("reconnaît un lettrage au solde de la facture ou au reste d’un règlement du dossier", () => {
    const invoice = (balance: string) =>
      `<Piece><Amount>5404.15</Amount><Balance>${balance}</Balance><Folder><Id>01-0002217</Id></Folder><Identity><Number>2217</Number></Identity><IsPayment>false</IsPayment></Piece>`;
    const payment = (balance: string, folder = "01-0002217") =>
      `<Piece><Amount>5404.15</Amount><Balance>${balance}</Balance><Folder><Id>${folder}</Id></Folder><Identity><Number>2216</Number></Identity><IsPayment>true</IsPayment></Piece>`;
    const read = (inner: string) =>
      mb3mLettrageFromXml(`<FindAllPiecesResponse><ResultCode>1</ResultCode>${inner}</FindAllPiecesResponse>`, "2217", {
        folderId: "01-0002217",
        folderScoped: true,
      });
    const lettered = read(`${invoice("0.00")}${payment("0.00")}`);
    assert.equal(lettered.lettered, true);
    assert.equal(lettered.seen, true);
    assert.equal(lettered.amount, 5404.15);
    assert.equal(lettered.balance, 0);
    const open = read(`${invoice("5404.15")}${payment("5404.15")}`);
    assert.equal(open.lettered, false);
    assert.equal(open.balance, 5404.15);
    const byPayment = read(`${invoice("5404.15")}${payment("0.00")}`);
    assert.equal(byPayment.lettered, true);
    const otherFolder = read(`${invoice("5404.15")}${payment("0.00", "01-9999999")}`);
    assert.equal(otherFolder.lettered, false);
    const byInvoice = read(invoice("5391.65"));
    assert.equal(byInvoice.lettered, true);
    assert.equal(byInvoice.balance, 5391.65);
  });

  it("lit le lettrage par FindAllPieces, sans écriture", async () => {
    arm();
    const actions: string[] = [];
    const snap = await mb3mReadLettrage(
      { number: "2217", folderId: "01-0002217", customerUid: "customer-uid" },
      async (_url, init) => {
        const action = String(new Headers(init?.headers).get("SOAPAction"));
        actions.push(action);
        const body = String(init?.body || "");
        assert.equal(body.includes("IncludePayments"), true);
        assert.equal(body.includes("AddPieces"), false);
        assert.equal(body.includes("CancelInvoice"), false);
        return new Response(
          `<FindAllPiecesResponse><ResultCode>1</ResultCode><TotalCount>1</TotalCount><Piece><Amount>5404.15</Amount><Balance>0</Balance><Folder><Id>01-0002217</Id></Folder><Identity><Number>2217</Number></Identity><IsPayment>false</IsPayment></Piece></FindAllPiecesResponse>`
        );
      }
    );
    assert.equal(snap.lettered, true);
    assert.equal(actions.every((action) => action.includes("FindAllPieces")), true);
    assert.equal(actions.some((action) => action.includes("AddPieces") || action.includes("CancelInvoice")), false);
  });

  it("cherche d’abord le dossier de la facture, puis les autres dossiers du client", async () => {
    arm();
    const folders: string[] = [];
    const rows = await mb3mFindCustomerPayments(
      "customer-uid",
      async (_url, init) => {
        const body = String(init?.body);
        const folder = body.match(/<FolderId>([^<]*)<\/FolderId>/)?.[1] || "";
        folders.push(folder);
        assert.equal(body.includes("FindPayments"), false);
        const number = folder === "01-0002007" ? "3000" : folder === "01-0002000" ? "2149" : "2149";
        const amount = number === "3000" ? "10" : "5330.29";
        const left = number === "3000" ? "10" : "561.19";
        return new Response(
          `<FindAllPiecesResponse><ResultCode>1</ResultCode><Payment><Number>${number}</Number><Amount>${amount}</Amount><Date>2026-10-15T00:00:00</Date><FolderId>${folder || "01-0002000"}</FolderId><UnmatchedAmount>${left}</UnmatchedAmount></Payment></FindAllPiecesResponse>`
        );
      },
      50,
      ["01-0002007", "01-0002000", "01-0002007"]
    );
    assert.deepEqual(folders, ["01-0002007", "01-0002000", ""]);
    assert.deepEqual(rows.map((row) => row.number), ["3000", "2149"]);
    assert.equal(rows.find((row) => row.number === "2149")?.folderId, "01-0002000");
    assert.equal(rows.find((row) => row.number === "2149")?.unmatched, 561.19);
  });

  it("lit les factures du client puis le détail, et change de dossier", async () => {
    arm();
    const pieces = await mb3mFindCustomerPieces("customer-uid", async (_url, init) => {
      const body = String(init?.body);
      const query = body.slice(body.indexOf("<FolderFindPiecesQuery"), body.indexOf("</FolderFindPiecesQuery>") + "</FolderFindPiecesQuery>".length);
      assert.equal(
        query,
        `<FolderFindPiecesQuery xmlns="http://schemas.mb3m.fr/Partners"><Customer><Uid>customer-uid</Uid></Customer><IncludeInvoices>true</IncludeInvoices><PageIndex>0</PageIndex><PageSize>50</PageSize></FolderFindPiecesQuery>`
      );
      assert.equal(body.includes("FolderFindAllPiecesRequest"), false);
      assert.equal(body.includes("CustomerIdentity"), false);
      assert.equal(new Headers(init?.headers).get("SOAPAction"), '"http://schemas.mb3m.fr/Partners/IFolderService/FindAllPieces"');
      return new Response(
        `<FindAllPiecesResponse><ResultCode>1</ResultCode><TotalCount>2</TotalCount><PieceSummary><Number>3001</Number><RefCommand> abc12 </RefCommand><Cancelled>false</Cancelled></PieceSummary><PieceSummary><Number>3002</Number><Cancelled>true</Cancelled></PieceSummary></FindAllPiecesResponse>`
      );
    });
    assert.equal(pieces[0]?.number, "3001");
    assert.equal(pieces[0]?.refCommand, "abc12");
    assert.equal(pieces[0]?.cancelled, false);
    assert.equal(pieces[1]?.cancelled, true);
    const pages: string[] = [];
    const paged = await mb3mFindCustomerPieces(
      "customer-uid",
      async (_url, init) => {
        const body = String(init?.body);
        const index = body.match(/<PageIndex>(\d+)<\/PageIndex>/)?.[1] || "";
        pages.push(index);
        const number = index === "0" ? "11" : "12";
        return new Response(
          `<FindAllPiecesResponse><ResultCode>1</ResultCode><TotalCount>2</TotalCount><PieceSummary><Number>${number}</Number><RefCommand>ABC</RefCommand></PieceSummary></FindAllPiecesResponse>`
        );
      },
      1
    );
    assert.deepEqual(pages, ["0", "1"]);
    assert.deepEqual(paged.map((piece) => piece.number), ["11", "12"]);
    const invoice = await mb3mGetInvoice("3001", async (_url, init) => {
      assert.equal(new Headers(init?.headers).get("SOAPAction"), '"http://schemas.mb3m.fr/Partners/IPieceService/Get"');
      assert.equal(String(init?.body).includes(mb3mPieceGetRequest("3001")), true);
      assert.equal(String(init?.body).includes("PieceGetInvoiceRequest"), false);
      return new Response(
        `<GetInvoiceResponse><ResultCode>1</ResultCode><Invoice><Number>3001</Number><RefCommand>ABC12</RefCommand><Date>2026-11-02T00:00:00</Date><Lines><InvoiceLine><ActivityId>2</ActivityId><NetPriceTotal>400</NetPriceTotal><MarginUnit>20</MarginUnit></InvoiceLine></Lines><Travelers><Traveler><Person><FirstName>Ada</FirstName><Name>Lovelace</Name></Person></Traveler></Travelers></Invoice></GetInvoiceResponse>`
      );
    });
    assert.equal(invoice.refCommand, "ABC12");
    assert.deepEqual(invoice.activityIds, [2]);
    assert.equal(invoice.amount, 420);
    assert.equal(invoice.date, "2026-11-02");
    assert.deepEqual(invoice.travelers, [{ firstName: "Ada", lastName: "Lovelace" }]);
    let body = "";
    await mb3mChangeFolder(
      {
        number: "2005",
        folderId: "01-0002007",
        folderUid: "b127ebaa-8fcd-4399-99c2-202611021224",
        pieceUid: "314042fe-f472-46cc-bbc3-202611031018",
      },
      async (_url, init) => {
        body = String(init?.body);
        assert.equal(new Headers(init?.headers).get("SOAPAction"), '"http://schemas.mb3m.fr/Partners/IPieceService/ChangeFolder"');
        return new Response(`<ChangeFolderResponse><ResultCode>1</ResultCode></ChangeFolderResponse>`);
      }
    );
    const request = body.slice(
      body.indexOf("<PieceChangeFolderRequest"),
      body.indexOf("</PieceChangeFolderRequest>") + "</PieceChangeFolderRequest>".length
    );
    assert.equal(
      request,
      `<PieceChangeFolderRequest xmlns="http://schemas.mb3m.fr/Partners"><Uid>314042fe-f472-46cc-bbc3-202611031018</Uid><Number>2005</Number><NewFolder><Id>01-0002007</Id><Uid>b127ebaa-8fcd-4399-99c2-202611021224</Uid></NewFolder></PieceChangeFolderRequest>`
    );
    assert.equal(body.includes("IFolderService"), false);
  });

  it("lit la facture Amadeus 2005 par son PNR, même préfixée", async () => {
    arm();
    const pieces = await mb3mFindCustomerPieces("customer-uid", async () => {
      return new Response(
        `<FindAllPiecesResponse xmlns:a="http://schemas.mb3m.fr/Partners"><ResultCode>1</ResultCode><TotalCount>1</TotalCount><a:Invoice><a:Number>2005</a:Number><a:RefCommand>Y2FYWL</a:RefCommand><a:FolderId i:nil="true"/><a:DatePrint>2026-10-01T10:00:00</a:DatePrint><a:Lines><a:InvoiceLine><a:RefPiece>9235449674</a:RefPiece><a:NetPriceTotal>598.72</a:NetPriceTotal></a:InvoiceLine><a:InvoiceLine><a:RefPiece>9235449675</a:RefPiece><a:NetPriceTotal>598.72</a:NetPriceTotal></a:InvoiceLine></a:Lines></a:Invoice></FindAllPiecesResponse>`
      );
    });
    assert.equal(pieces.length, 1);
    assert.equal(pieces[0]?.number, "2005");
    assert.equal(pieces[0]?.refCommand, "Y2FYWL");
    assert.equal(pieces[0]?.folderId, null);
    assert.equal(pieces[0]?.printed, true);
    assert.equal(pieces[0]?.amount, 1197.44);
    assert.equal(pieces[0]?.cancelled, false);
    const listed = await mb3mFindCustomerPieces("92c5a491-b764-4c07-9a08-ebf0e56a21a4", async () => {
      return new Response(
        `<FindAllPiecesResponse><ResultCode>1</ResultCode><TotalCount>1</TotalCount><Invoice><Customer><Uid>92c5a491-b764-4c07-9a08-ebf0e56a21a4</Uid></Customer><Folder><Id>01-0002007</Id><Uid>b127ebaa-8fcd-4399-99c2-202611021224</Uid></Folder><Identity><Number>2005</Number><Uid>b0ffa2ce-0adb-4ba9-8214-202609141014</Uid></Identity><RefCommand>Y2FYWL</RefCommand></Invoice></FindAllPiecesResponse>`
      );
    });
    assert.equal(listed[0]?.number, "2005");
    assert.equal(listed[0]?.uid, "b0ffa2ce-0adb-4ba9-8214-202609141014");
    assert.equal(
      mb3mEntityUid(
        `<Invoice><CustomerIdentity><Uid>92c5a491-b764-4c07-9a08-ebf0e56a21a4</Uid></CustomerIdentity><FolderIdentity><Uid>b127ebaa-8fcd-4399-99c2-202611021224</Uid></FolderIdentity><Identity><Uid>b0ffa2ce-0adb-4ba9-8214-202609141014</Uid></Identity></Invoice>`
      ),
      "b0ffa2ce-0adb-4ba9-8214-202609141014"
    );
    let calls = 0;
    const detail = await mb3mGetInvoice("2005", async (_url, init) => {
      calls += 1;
      const body = String(init?.body);
      assert.equal(body.includes(mb3mPieceGetRequest("2005")), true);
      assert.equal(body.includes("PieceGetInvoiceRequest"), false);
      const action = String(new Headers(init?.headers).get("SOAPAction"));
      if (calls === 1) {
        assert.equal(action, '"http://schemas.mb3m.fr/Partners/IPieceService/Get"');
        return new Response(`<Fault><faultstring>ContractFilter mismatch</faultstring></Fault>`, { status: 500 });
      }
      assert.equal(action, '"http://schemas.mb3m.fr/Partners/IPieceService/GetInvoice"');
      return new Response(
        `<GetInvoiceResponse><ResultCode>1</ResultCode><Invoice><Number>2005</Number><RefCommand>Y2FYWL</RefCommand><Lines><InvoiceLine><RefPiece>9235449674</RefPiece><NetPriceTotal>598.72</NetPriceTotal></InvoiceLine><InvoiceLine><RefPiece>9235449675</RefPiece><NetPriceTotal>598.72</NetPriceTotal></InvoiceLine></Lines></Invoice></GetInvoiceResponse>`
      );
    });
    assert.equal(calls, 2);
    assert.equal(detail.refCommand, "Y2FYWL");
    assert.equal(detail.amount, 1197.44);
  });

  it("refuse d’imprimer, de valider ou de finaliser une pièce", async () => {
    arm();
    const sent: string[] = [];
    const fetchImpl = async () => {
      sent.push("appel");
      return new Response("<ok/>");
    };
    for (const action of ["PrintInvoice", "Validate", "Finalize"]) {
      await assert.rejects(
        () => mb3mSoap("FolderService", "IFolderService", action, `<${action}/>`, fetchImpl),
        (error: unknown) => error instanceof Mb3mError && /n’imprime pas/.test(error.message) && error.message.includes(action)
      );
    }
    await assert.rejects(
      () => mb3mSoap("PieceService", "IPieceService", "Print", "<Print/>", fetchImpl),
      /n’imprime pas/
    );
    assert.equal(sent.length, 0);
    assert.equal(mb3mCreditNoteAllowed(), false);
    assert.equal(
      MB3M_ALLOWED_CALLS.some((pair) => /print|validate|finali/i.test(pair[1])),
      false
    );
  });

  it("envoie AddPieces sans champ d’impression ni de validation", async () => {
    arm();
    let body = "";
    await mb3mAddInvoice(
      {
        folderId: "22-0000025",
        customerUid: "ac53a900-3ab4-4e41-bfce-0af005dfde72",
        title: "Séjour",
        lines: [{ label: "Hôtel", quantity: 1, netPriceUnit: 100, netPriceTotal: 100, marginUnit: 10 }],
      },
      async (_url, init) => {
        body = String(init?.body);
        return new Response(
          `<FolderOperationResponse><ResultCode>1</ResultCode><Invoices><Invoice><Number>4542</Number></Invoice></Invoices></FolderOperationResponse>`
        );
      }
    );
    assert.equal(mb3mIssueField(body), null);
    assert.equal(/<(?:DatePrint|PrintedDate|Validate|Finalize|Validation)\b/i.test(body), false);
    const sent: string[] = [];
    await assert.rejects(
      () =>
        mb3mSoap(
          "FolderService",
          "IFolderService",
          "AddPieces",
          `<FolderAddPiecesRequest><Invoice><DatePrint>2026-01-01</DatePrint><Validate>true</Validate></Invoice></FolderAddPiecesRequest>`,
          async () => {
            sent.push("appel");
            return new Response("<ok/>");
          }
        ),
      (error: unknown) => error instanceof Mb3mError && /DatePrint/.test(error.message)
    );
    assert.equal(sent.length, 0);
  });

  it("refuse d’annuler une pièce déjà imprimée", async () => {
    arm();
    const actions: string[] = [];
    const fetchImpl = async (_url: URL | RequestInfo, init?: RequestInit) => {
      const action = String(new Headers(init?.headers).get("SOAPAction"));
      actions.push(action);
      if (action.includes("CancelInvoice")) return new Response("<ne-doit-pas-partir/>");
      return new Response(
        `<FindAllPiecesResponse><ResultCode>1</ResultCode><TotalCount>1</TotalCount><Invoice><Number>4531</Number><DatePrint>2026-10-12T11:59:25</DatePrint></Invoice></FindAllPiecesResponse>`
      );
    };
    await assert.rejects(
      () => mb3mCancelInvoice("01-0002000", "4531", fetchImpl),
      (error: unknown) => error instanceof Mb3mError && /imprimée/.test(error.message)
    );
    assert.equal(actions.some((action) => action.includes("CancelInvoice")), false);
    await assert.rejects(
      () =>
        mb3mAddInvoice(
          {
            folderId: "01-0002000",
            customerUid: "ac53a900-3ab4-4e41-bfce-0af005dfde72",
            title: "Séjour",
            lines: [{ label: "Hôtel", quantity: 1, netPriceUnit: 10, netPriceTotal: 10 }],
            replacesNumber: "4531",
          },
          fetchImpl
        ),
      /imprimée/
    );
    assert.equal(actions.some((action) => action.includes("AddPieces")), false);
    actions.length = 0;
    await mb3mCancelInvoice("01-0002000", "4531", async (_url, init) => {
      const action = String(new Headers(init?.headers).get("SOAPAction"));
      actions.push(action);
      if (action.includes("FindAllPieces")) {
        return new Response(
          `<FindAllPiecesResponse><ResultCode>1</ResultCode><TotalCount>1</TotalCount><Invoice><Number>4531</Number></Invoice></FindAllPiecesResponse>`
        );
      }
      return new Response(`<FolderOperationResponse><ResultCode>1</ResultCode></FolderOperationResponse>`);
    });
    assert.equal(actions.some((action) => action.includes("CancelInvoice")), true);
  });

  it("refuse l’avoir sans MB3M_ALLOW_CREDIT_NOTE", async () => {
    arm();
    delete process.env.MB3M_ALLOW_CREDIT_NOTE;
    assert.equal(mb3mCreditNoteAllowed(), false);
    let sent = false;
    await assert.rejects(
      () =>
        mb3mAddCreditNote(
          {
            folderId: "22-0000025",
            customerUid: "ac53a900-3ab4-4e41-bfce-0af005dfde72",
            folderTitle: "Séjour",
            folderType: "Prestation",
            dateStart: "2026-11-01",
            dateEnd: "2026-11-08",
            title: "Avoir",
            lines: [{ label: "Hôtel", quantity: 1, netPriceUnit: 10, netPriceTotal: 10, activityId: 3 }],
          },
          async () => {
            sent = true;
            return new Response("<ok/>");
          }
        ),
      (error: unknown) => error instanceof Mb3mError && error.message === MB3M_CREDIT_NOTE_REFUSAL
    );
    assert.equal(sent, false);
  });

  it("lit le compte d’une facture sans rien écrire", async () => {
    arm();
    const uid = "88c34835-4023-4af7-b18c-7124bffe8144";
    const xml = `<FindAllPiecesResponse><ResultCode>1</ResultCode><Piece><Customer><Identity><Uid>${uid}</Uid><Number>41</Number></Identity></Customer><Identity><Number>2296</Number><Uid>piece-2296</Uid></Identity><IsPayment>false</IsPayment><Amount>20429</Amount></Piece><Piece><Customer><Uid>autre-compte</Uid></Customer><Identity><Number>2296</Number></Identity><IsPayment>true</IsPayment></Piece></FindAllPiecesResponse>`;
    assert.equal(mb3mInvoiceCustomerUid(xml, "002296"), uid);
    assert.equal(
      mb3mInvoiceCustomerUid(
        `<FindAllPiecesResponse><Piece><Customer><Uid>${uid}</Uid></Customer><Identity><Number>2296</Number></Identity><Cancelled>true</Cancelled></Piece></FindAllPiecesResponse>`,
        "2296"
      ),
      null
    );
    const actions: string[] = [];
    const found = await mb3mReadInvoiceCustomer("002296", async (_url, init) => {
      const body = String(init?.body);
      actions.push(new Headers(init?.headers).get("SOAPAction") || "");
      assert.match(body, /<Number>2296<\/Number>/);
      assert.equal(/AddPieces|SavePayment|CancelInvoice|WriteMatching|<CreditNote/.test(body), false);
      return new Response(xml);
    });
    assert.equal(found, uid);
    assert.deepEqual(actions, ['"http://schemas.mb3m.fr/Partners/IFolderService/FindAllPieces"']);
  });
});

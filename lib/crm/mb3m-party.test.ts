import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mb3mCompanyButtons, mb3mCompanyError, mb3mCompanyIsNamed } from "./mb3m-companies";
import { mb3mCompanyDraft, mb3mFicheBlocker, mb3mHandCompanies, mb3mPersonDraft, mb3mPersonSubject, pickSharedMb3mUid } from "./mb3m-party";

const customerId = "11111111-2222-4333-8444-555555555555";

describe("fiche MB3M", () => {
  it("attend une adresse complète avant d’envoyer la personne", () => {
    assert.equal(
      mb3mPersonDraft({
        id: customerId,
        first_name: "Ada",
        last_name: "Lovelace",
        email: "ada@example.invalid",
        billing_email: null,
        billing_address_line: null,
        billing_postal_code: null,
        billing_city: null,
        billing_country: null,
        address_line: null,
        postal_code: null,
        city: null,
        country: null,
      }),
      null
    );
    const draft = mb3mPersonDraft({
      id: customerId,
      first_name: "Ada",
      last_name: "Lovelace",
      email: "ada@example.invalid",
      billing_email: "compta@example.invalid",
      billing_address_line: "9 avenue du Compte",
      billing_postal_code: "69001",
      billing_city: "Lyon",
      billing_country: "France",
      address_line: "1 rue du Test",
      postal_code: "75001",
      city: "Paris",
      country: "France",
    });
    assert.equal(draft?.firstName, "Ada");
    assert.equal(draft?.name, "Lovelace");
    assert.equal(draft?.email, "compta@example.invalid");
    assert.equal(draft?.address.city, "Lyon");
    assert.equal(draft?.address.countryCode, "FR");
    assert.equal(draft?.partnerId, "11111111222243");
    assert.equal(draft?.civility, "Unknown");
    const full = mb3mPersonDraft({
      id: customerId,
      first_name: "Ada",
      last_name: "Lovelace",
      email: "ada@example.invalid",
      phone: "+33600000000",
      phone_secondary: "+33100000000",
      sex: "F",
      birth_date: "1815-12-10",
      nationality: "Française",
      billing_email: null,
      billing_address_line: null,
      billing_postal_code: null,
      billing_city: null,
      billing_country: null,
      address_line: "1 rue du Test",
      postal_code: "75001",
      city: "Paris",
      country: "France",
    });
    assert.equal(full?.civility, "Mme");
    assert.equal(full?.birthDate, "1815-12-10");
    assert.equal(full?.country, "FR");
    assert.equal(full?.mobileNumber, "+33600000000");
    assert.equal(full?.phoneNumber, "+33100000000");
    assert.equal(full?.email, "ada@example.invalid");
    const kosovo = mb3mPersonDraft({
      id: customerId,
      first_name: "Agon",
      last_name: "Hoxha",
      email: null,
      billing_email: null,
      billing_address_line: null,
      billing_postal_code: null,
      billing_city: null,
      billing_country: null,
      address_line: "Rr. Tirana",
      postal_code: "10000",
      city: "Prishtine",
      country: "XK",
    });
    assert.equal(kosovo?.address.countryCode, "RS");
    assert.equal(kosovo?.address.city, "Prishtine");
  });

  it("envoie la société avec son adresse de facturation", () => {
    assert.equal(
      mb3mCompanyDraft({
        id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        company_name: "OZB",
        billing_email: null,
        billing_address_line: null,
        billing_postal_code: "75001",
        billing_city: "Paris",
        billing_country: "France",
      }),
      null
    );
    const draft = mb3mCompanyDraft({
      id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      company_name: "OZB",
      billing_email: "compta@example.invalid",
      billing_address_line: "2 rue de la Paix",
      billing_postal_code: "75002",
      billing_city: "Paris",
      billing_country: "France",
    });
    assert.equal(draft?.name, "OZB");
    assert.equal(draft?.commercialName, "OZB");
    assert.equal(draft?.email, "compta@example.invalid");
    assert.equal(draft?.address.line1, "2 rue de la Paix");
    assert.equal("siret" in (draft || {}), false);
    const fromCustomer = mb3mCompanyDraft(
      {
        id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        company_name: "OZB",
        siret: "12345678900012",
        vat_number: "FR123",
        billing_email: null,
        billing_address_line: "2 rue de la Paix",
        billing_postal_code: "75002",
        billing_city: "Paris",
        billing_country: "France",
      },
      { email: "ada@example.invalid", phone: "+33600000000" }
    );
    assert.equal(fromCustomer?.email, "ada@example.invalid");
    assert.equal(fromCustomer?.phoneNumber, "+33600000000");
    assert.deepEqual(mb3mHandCompanies([{ company_name: "OZB", siret: "12345678900012", vat_number: "FR123" }]), [
      { name: "OZB", siret: "12345678900012", vatNumber: "FR123", registrationNumber: null },
    ]);
    const kosovo = mb3mCompanyDraft({
      id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      company_name: "BEELYNQ LLC",
      registration_number: "810123456",
      vat_number: "810123456",
      billing_email: "agon@beelynq.com",
      billing_address_line: 'Rr. "Tirana", Arberia III, Lokali 12-1',
      billing_postal_code: null,
      billing_city: "Prishtine",
      billing_country: "Kosova",
    });
    assert.equal(kosovo?.address.city, "Prishtine");
    assert.equal(kosovo?.address.postalCode, "");
    assert.equal(kosovo?.address.countryCode, "RS");
    assert.equal("siret" in (kosovo || {}), false);
    const buttons = mb3mCompanyButtons([
      {
        id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        company_name: "LYNQ CONSULTING",
        siret: "93788754500013",
        vat_number: "FR40937887545",
        billing_address_line: "10 rue",
        billing_postal_code: "92200",
        billing_city: "Neuilly-sur-Seine",
      },
      {
        id: "bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        company_name: "BEELYNQ LLC",
        siret: null,
        vat_number: null,
        billing_address_line: 'Rr. "Tirana"',
        billing_postal_code: null,
        billing_city: "Prishtine",
      },
    ]);
    assert.equal(buttons.length, 2);
    assert.equal(buttons[0]?.ready, true);
    assert.equal(buttons[0]?.name, "LYNQ CONSULTING");
    assert.equal(buttons[1]?.ready, false);
    assert.match(buttons[1]?.reason || "", /code postal/);
    assert.equal(mb3mCompanyError("BEELYNQ LLC", "MB3M refuse l’adresse sans code postal."), "BEELYNQ LLC : MB3M refuse l’adresse sans code postal.");
  });

  it("une adresse sans raison sociale n’est pas une société, même hors de France", () => {
    const emptyAddress = {
      billing_email: null,
      billing_address_line: null,
      billing_postal_code: null,
      billing_city: null,
      billing_country: null,
      address_line: null,
      postal_code: null,
      city: null,
      country: null,
    };
    const israel = mb3mPersonDraft({
      id: customerId,
      first_name: "Noa",
      last_name: "Levi",
      email: "noa@example.invalid",
      ...emptyAddress,
      billing_address_line: "22 Mendeli Mokher Sfarim",
      billing_postal_code: "46140",
      billing_city: "Herzliya",
      billing_country: "IL",
    });
    assert.equal(israel?.address.line1, "22 Mendeli Mokher Sfarim");
    assert.equal(israel?.address.postalCode, "46140");
    assert.equal(israel?.address.city, "Herzliya");
    assert.equal(israel?.address.countryCode, "IL");

    const nameless = {
      id: "cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      company_name: null,
      billing_address_line: "22 Mendeli Mokher Sfarim",
      billing_postal_code: "46140",
      billing_city: "Herzliya",
      billing_country: "IL",
    };
    assert.equal(mb3mCompanyIsNamed(nameless), false);
    assert.equal(mb3mCompanyDraft({ ...nameless, billing_email: null }), null);
    assert.equal(mb3mCompanyButtons([nameless]).length, 0);

    const fromRow = mb3mPersonDraft(
      mb3mPersonSubject(
        {
          id: customerId,
          first_name: "Noa",
          last_name: "Levi",
          email: null,
          ...emptyAddress,
        },
        [nameless]
      )
    );
    assert.equal(fromRow?.address.countryCode, "IL");
    assert.equal(fromRow?.address.postalCode, "46140");
    assert.equal(fromRow?.address.city, "Herzliya");

    const buttons = mb3mCompanyButtons([
      nameless,
      {
        id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        company_name: "OZB",
        billing_address_line: "2 rue de la Paix",
        billing_postal_code: "75002",
        billing_city: "Paris",
      },
    ]);
    assert.equal(buttons.length, 1);
    assert.equal(buttons[0]?.name, "OZB");
    assert.equal(buttons[0]?.ready, true);
  });

  it("éteint le bouton tant que l’adresse manque", () => {
    const previous = {
      user: process.env.MB3M_API_USER,
      password: process.env.MB3M_API_PASSWORD,
      vercel: process.env.VERCEL_ENV,
    };
    delete process.env.VERCEL_ENV;
    process.env.MB3M_API_USER = "user1750@partner";
    process.env.MB3M_API_PASSWORD = "secret";
    const empty = {
      id: customerId,
      first_name: "Ada",
      last_name: "Lovelace",
      email: null,
      billing_email: null,
      billing_address_line: null,
      billing_postal_code: null,
      billing_city: null,
      billing_country: null,
      address_line: null,
      postal_code: null,
      city: null,
      country: null,
    };
    try {
      assert.equal(mb3mFicheBlocker(empty), "Ajoutez l’adresse avant d’envoyer la fiche.");
      assert.equal(
        mb3mFicheBlocker({
          ...empty,
          address_line: "1 rue du Test",
          postal_code: "75001",
          city: "Paris",
          country: "France",
        }),
        null
      );
      assert.equal(
        mb3mFicheBlocker(empty, [
          {
            company_name: null,
            billing_address_line: "22 Mendeli Mokher Sfarim",
            billing_postal_code: "46140",
            billing_city: "Herzliya",
            billing_country: "IL",
          },
        ]),
        null
      );
    } finally {
      restore("MB3M_API_USER", previous.user);
      restore("MB3M_API_PASSWORD", previous.password);
      restore("VERCEL_ENV", previous.vercel);
    }
  });
});

describe("client MB3M d’une société partagée", () => {
  it("Nilos : Raphaël reprend le client de sa fiche, Eytan le sien", () => {
    const raphael = "b3fcd713-d0fa-4eb3-8897-49c05e1c36ae";
    const eytan = "c43582ca-a3e4-4dec-8ad6-6355c126df30";
    assert.deepEqual(
      pickSharedMb3mUid({ billingUid: raphael, companyUid: null, linkedUids: [raphael, eytan] }),
      { uid: raphael }
    );
    assert.deepEqual(
      pickSharedMb3mUid({ billingUid: eytan, companyUid: raphael, linkedUids: [raphael, eytan] }),
      { uid: eytan }
    );
    assert.deepEqual(pickSharedMb3mUid({ billingUid: null, companyUid: null, linkedUids: [raphael, eytan] }), {
      ambiguous: true,
    });
    assert.deepEqual(pickSharedMb3mUid({ billingUid: null, companyUid: raphael, linkedUids: [raphael, eytan] }), {
      uid: raphael,
    });
  });
});

function restore(key: "MB3M_API_USER" | "MB3M_API_PASSWORD" | "VERCEL_ENV", value: string | undefined) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

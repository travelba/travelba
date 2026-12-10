const FOREIGN_KEYS = ["customer_id", "client_id", "customer"] as const;

/**
 * Le relevé de l’espace client suit la session.
 * Un identifiant de compte dans l’adresse ne change pas le client lu.
 */
export function clientStatementScope(sessionCustomerId: string, requestUrl: string) {
  let asked = "";
  try {
    const params = new URL(requestUrl).searchParams;
    for (const key of FOREIGN_KEYS) {
      const value = (params.get(key) || "").trim();
      if (value) {
        asked = value;
        break;
      }
    }
  } catch {
    asked = "";
  }
  return {
    customerId: sessionCustomerId,
    refused: Boolean(asked) && asked !== sessionCustomerId,
  };
}

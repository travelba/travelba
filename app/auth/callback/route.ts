import { handleAuthCallback } from "@/lib/crm/auth-callback";

export async function GET(request: Request) {
  return handleAuthCallback(request);
}

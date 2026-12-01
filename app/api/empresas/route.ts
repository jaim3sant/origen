import { readCompanyColors } from "../../../lib/company-color-store";
import { asc } from "drizzle-orm";
import { getDb } from "../../../db";
import { companies } from "../../../db/schema";
import { isAdmin } from "../../../lib/admin-auth";
import { canonicalAdminCompanyName } from "../../../lib/guide-input";

export async function GET(request: Request) {
  if (!(await isAdmin(request))) return Response.json({ error: "Acceso no autorizado" }, { status: 401 });
  try {
    const db = getDb();
    const rows = await db.select({ name: companies.name }).from(companies).orderBy(asc(companies.name));
    const names = [...new Set([...rows.map((row) => row.name)].map(canonicalAdminCompanyName))]
      .filter((name) => name.toLocaleLowerCase("es") !== "origen especiales")
      .sort((a, b) => a.localeCompare(b, "es"));
    return Response.json({ empresas: names, colores: await readCompanyColors() }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "No se pudieron cargar las empresas" }, { status: 500 });
  }
}

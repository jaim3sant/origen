import { isAdmin } from "../../../../lib/admin-auth";
import { ClientAccountError, createClientAccount, listClientAccounts, updateClientAccount } from "../../../../lib/client-accounts";

export async function GET(request: Request) {
  if (!(await isAdmin(request))) return Response.json({ error: "Acceso no autorizado" }, { status: 401 });
  try {
    return Response.json({ clientes: await listClientAccounts() }, { headers: { "cache-control": "private, no-store" } });
  } catch {
    return Response.json({ error: "No se pudieron cargar los clientes. Reintenta." }, { status: 500 });
  }
}
export async function POST(request: Request) {
  if (!(await isAdmin(request))) return Response.json({ error: "Acceso no autorizado" }, { status: 401 });
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ClientAccountError("Completa los datos del cliente.", 400);
    const cliente = await createClientAccount(body);
    return Response.json({ cliente }, { status: 201, headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    const status = error instanceof ClientAccountError ? error.status : error instanceof SyntaxError ? 400 : 500;
    return Response.json({ error: error instanceof ClientAccountError ? error.message : status === 400 ? "Solicitud inválida." : "No se pudo crear el cliente. Reintenta." }, { status });
  }
}

async function change(request: Request, remove: boolean) {
  if (!(await isAdmin(request))) return Response.json({ error: "Acceso no autorizado" }, { status: 401 });
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ClientAccountError("Solicitud inválida.", 400);
    const cliente = await updateClientAccount(body, remove);
    return Response.json({ cliente, ok: true }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    const status = error instanceof ClientAccountError ? error.status : error instanceof SyntaxError ? 400 : 500;
    return Response.json({ error: error instanceof ClientAccountError ? error.message : status === 400 ? "Solicitud inválida." : "No se pudo actualizar el usuario. Reintenta." }, { status });
  }
}
export async function PATCH(request: Request) { return change(request, false); }
export async function DELETE(request: Request) { return change(request, true); }

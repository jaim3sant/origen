import { getAdminSession } from "../../../../lib/admin-auth";
import { AdminAccountError, createAdmin, listAdmins, updateAdmin } from "../../../../lib/admin-accounts";

const headers = { "Cache-Control": "private, no-store" };
const unauthorized = () => Response.json({ error: "Acceso no autorizado" }, { status: 401, headers });

export async function GET(request: Request) {
  const admin = await getAdminSession(request);
  if (!admin) return unauthorized();
  try { return Response.json({ administradores: await listAdmins(), actual: admin }, { headers }); }
  catch { return Response.json({ error: "No se pudieron cargar los administradores. Reintenta." }, { status: 500, headers }); }
}

async function write(request: Request, action: "create" | "update" | "remove") {
  const admin = await getAdminSession(request);
  if (!admin) return unauthorized();
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new AdminAccountError("Solicitud inválida.");
    const administrador = action === "create" ? await createAdmin(body) : await updateAdmin(body, admin.id, action === "remove");
    return Response.json({ ok: true, administrador }, { status: action === "create" ? 201 : 200, headers });
  } catch (error) {
    const status = error instanceof AdminAccountError ? error.status : error instanceof SyntaxError ? 400 : 500;
    const message = error instanceof AdminAccountError ? error.message : status === 400 ? "Solicitud inválida." : "No se pudo guardar el administrador. Reintenta.";
    return Response.json({ error: message }, { status, headers });
  }
}

export async function POST(request: Request) { return write(request, "create"); }
export async function PATCH(request: Request) { return write(request, "update"); }
export async function DELETE(request: Request) { return write(request, "remove"); }

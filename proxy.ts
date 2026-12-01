import { NextResponse, type NextRequest } from "next/server";
import { recoverPendingSheets, shouldRecoverSheets } from "./lib/background";
import { installRuntime } from "./lib/runtime";

// Antes en worker/index.ts: tras las peticiones operativas a la API se reintenta
// en segundo plano una operación pendiente de Google Sheets.
export function proxy(request: NextRequest) {
  installRuntime();
  if (shouldRecoverSheets(request.nextUrl.pathname, request.method)) recoverPendingSheets();
  return NextResponse.next();
}

export const config = { matcher: "/api/:path*" };

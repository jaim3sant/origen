// Sustituye al Worker compilado (dist/server/index.js) que usaban las pruebas de
// API: misma firma fetch(request, env, ctx), pero despacha a los Route Handlers
// de app/api y aplica la lógica de proxy.ts y lib/runtime.ts con el env de prueba.
import { existsSync } from "node:fs";
import { recoverPendingSheets, shouldRecoverSheets } from "../../lib/background.ts";

const SECRETS = ["ADMIN_PIN", "SESSION_SECRET", "SHEETS_WEBHOOK_URL", "SHEETS_SECURITY_KEY", "V1_ROLLOUT_TOKEN", "REPAIR_TOKEN", "CLIENT_AUTH_SECRET", "DRIVER_PIN", "DRIVER_SESSION_SECRET", "SHEETS_GUIDE_TYPE", "SMTP2GO_API_KEY", "EMAIL_FROM", "EMAIL_REPLY_TO", "AGENDA_EMAILS"];

export default {
  async fetch(request, env, ctx) {
    globalThis.__ORIGEN_RUNTIME_INSTALLED__ = true;
    globalThis.__ORIGEN_DB__ = env.DB;
    globalThis.__ORIGEN_PROOF_BUCKET__ = env.BUCKET;
    for (const name of SECRETS) globalThis[`__ORIGEN_${name}__`] = env[`ORIGEN_${name}`];
    globalThis.__ORIGEN_WAIT_UNTIL__ = (promise) => ctx.waitUntil(promise);

    const url = new URL(request.url);
    const file = new URL(`../../app${url.pathname}/route.ts`, import.meta.url);
    if (!url.pathname.startsWith("/api/") || !existsSync(file)) return new Response("Not found", { status: 404 });
    const handler = (await import(file.href))[request.method];
    if (!handler) return new Response(null, { status: 405 });
    const response = await handler(request);
    if (shouldRecoverSheets(url.pathname, request.method)) recoverPendingSheets();
    return response;
  },
};

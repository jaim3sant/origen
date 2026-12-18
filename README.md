# Origen Solicitudes de Entrega

Plataforma de solicitudes de entrega de Origen Logistics: portal de clientes,
panel de administración, vista de choferes, seguimiento público, comprobantes con
foto y sincronización con Google Sheets.

Migrada desde ChatGPT Sites (Cloudflare Workers + D1 + R2, versión 103) a
Next.js estándar para desplegar en Vercel con Turso (libSQL) y Cloudflare R2.

## Arquitectura

- **Next.js 16 App Router**, React 19, TypeScript, Tailwind CSS 4.
- **Base de datos:** Turso/libSQL (SQLite). `db/d1-libsql.ts` expone la interfaz de
  Cloudflare D1, así que las consultas y el driver D1 de Drizzle no cambiaron.
- **Fotos de comprobantes:** R2 del cliente por su API S3 (`lib/proof-bucket.ts`).
- **`lib/runtime.ts`:** reemplaza al Worker de Cloudflare; instala la base, las fotos
  y los secretos en las variables globales que usa el código.
- **`proxy.ts`:** tras las peticiones operativas a `/api/*` reintenta en segundo
  plano (`after()`) una operación pendiente de Google Sheets.

## Accesos

Todas las cuentas viven en la base de datos y se administran desde el panel:

| Rol | Tabla | Cómo entra |
| --- | --- | --- |
| Administrador | `admin_accounts` | Usuario y contraseña (panel → Administradores) |
| Cliente | `client_accounts` | Usuario y contraseña (panel → Clientes) |
| Chofer | `driver_accounts` | Usuario y contraseña (panel → Choferes) |

- `ORIGEN_ADMIN_PIN` solo sirve para la **configuración inicial**: abre el panel
  mientras no haya ningún administrador activo, para crear el primero. En cuanto
  existe uno, la clave deja de funcionar.
- La clave compartida de choferes (`ORIGEN_DRIVER_PIN`) queda desactivada si hay
  choferes con usuario propio; se puede reactivar desde el panel.
- Las sesiones están firmadas, vencen y se cierran al desactivar la cuenta o
  cambiar su contraseña.
- Las variables `ORIGEN_CLIENT_CREDENTIALS*` ya no se usan: sus cuentas se importan a
  la base con `npm run db:import-clients`.

## Desarrollo local

Requiere Node.js 22.13 o superior.

```bash
npm ci
cp .env.example .env.local                      # completar con valores de prueba
npm run db:import-export                        # crea local.db desde datos_privados/ y copia las fotos
npm run db:migrate                              # aplica las migraciones posteriores a v103
npm run db:import-clients -- clientes.csv       # registra las empresas de clientes.csv
npm run admin:create -- --usuario tu.usuario --nombre "Tu nombre"
npm run dev
```

Sin `TURSO_DATABASE_URL` se usa `local.db`; sin variables `R2_*`, la carpeta
`.local-bucket/`. En local, `ORIGEN_SHEETS_WEBHOOK_URL` debe apuntar a una copia de
prueba del Sheet, nunca al de producción.

## Google Maps

Las direcciones de entrega (y la de retiro en el registro de clientes) tienen un
buscador de Google: se elige el lugar, se ajusta el pin si hace falta y la guía
guarda el lugar y sus coordenadas. "Ver en el mapa" y Waze abren ese punto exacto;
las guías sin ubicación siguen buscando la dirección escrita.

Requiere `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`: una clave con **Maps JavaScript API** y
**Places API (New)**, restringida a los dominios de la app (y `http://localhost:3000/*`
para desarrollo). Se incrusta al compilar, así que en Vercel debe definirse antes del
build. Sin la clave, el campo de dirección funciona como texto normal.

## Tipos de guía

Cada guía es **Envío** (se muestra como "Envío/Retiro": un retiro tiene el mismo precio y
las mismas opciones, así que no se distingue) o **Devolución** (del punto indicado a la
bodega del cliente). Se elige al crearla en el portal y en el panel, y administración puede
corregirla. Es independiente del tipo de servicio.

Las devoluciones llevan además un motivo, **Por descarte** o **Devolución comercial**
(internamente y en el Sheet: `Caducados` y `Documental`, los valores que usa la fórmula de
tarifa), y un destino: bodega del cliente, **desechar** (solo por descarte; el chofer sube
fotos como constancia) u otra dirección.

El tipo, el motivo y el destino se envían al Google Sheet como `tipoGuia`,
`motivoDevolucion` y `destinoDevolucion` solo con `ORIGEN_SHEETS_GUIDE_TYPE=1`.
Activarla únicamente cuando la hoja tenga las columnas "Tipo guia", "Motivo devolucion" y
"Destino devolucion" y el Apps Script (V11) las escriba y las devuelva en `verifiedValues`;
si no, las guías quedarían sin sincronizar.

## Correos automáticos

| Correo | Quién lo recibe | Cuándo | Desde |
| --- | --- | --- | --- |
| Nueva guía | `NOTIFICATION_EMAILS` del Apps Script (Jaime, comercial y jefe de operaciones) | Al crearse una guía | Apps Script (`MailApp`) |
| Guía confirmada | Correo de avisos de la empresa | Cuando la guía pasa a **Confirmada** (botón "Confirmar guía" del chofer o cambio de estado en el panel) | App (SMTP2Go) |
| Guía sin disponibilidad | Correo de avisos de la empresa | Cuando administración marca **Sin disponibilidad** (texto aprobado por el cliente) | App (SMTP2Go) |
| Agenda de mañana | `ORIGEN_AGENDA_EMAILS` (socios) | Todos los días a las 21:00 de Ecuador (`vercel.json`) | App (SMTP2Go) |

- El **correo de avisos** es por empresa: se edita en Panel → Clientes y lo comparten todos
  sus usuarios. Admite varios correos separados por coma. Al aprobar un registro se usa
  el correo de contacto si la empresa aún no tiene uno. Sin correo, no se avisa al cliente.
- **Sin disponibilidad** es un estado propio (no *Cancelada*): el botón aparece en guías
  Solicitadas o Confirmadas, pide confirmación (porque avisa al cliente) y no lleva motivo. El
  cliente ve el estado en su historial y recibe el correo con el texto aprobado. La guía deja de
  contar en rutas, alertas y cajas activas.
- Cada correo se envía **una sola vez** (`email_log`): volver a confirmar una guía no lo
  repite, y la agenda de un día no sale dos veces. Si SMTP2Go falla o rechaza un destinatario, queda como `failed` y el siguiente intento lo reenvía.
- **Configuración:** se usa la API HTTP de [SMTP2Go](https://www.smtp2go.com) (la cuenta que
  ya tiene Origen), no SMTP. En SMTP2Go: *Sending → Verified Senders* con el dominio
  `origenlogistics.com` verificado (o al menos el remitente de `ORIGEN_EMAIL_FROM`), y
  *Sending → API Keys* → crear una clave con permiso de **Emails → /email/send**. Definir en
  Vercel `ORIGEN_SMTP2GO_API_KEY`, `ORIGEN_EMAIL_FROM`, `ORIGEN_EMAIL_REPLY_TO`,
  `ORIGEN_AGENDA_EMAILS` y `CRON_SECRET`. Sin la clave la app funciona igual, pero no envía estos correos.
- **Probar la agenda a mano:**
  `curl -H "Authorization: Bearer $CRON_SECRET" "https://<dominio>/api/cron/agenda?fecha=AAAA-MM-DD"`.
  En el plan Hobby de Vercel el cron puede ejecutarse en cualquier momento de esa hora (21:00–21:59).

## Puesta en producción (Turso)

Los datos de producción van en `.env.production.local` (ignorado por git), nunca en
`.env.local`: `TURSO_DATABASE_URL`, `TURSO_DATABASE_TURSO_AUTH_TOKEN` (los nombres que
crea la integración de Turso en Vercel) y las cuatro `R2_*`. Con ese archivo:

```bash
set -a; . ./.env.production.local; set +a
node scripts/import-sites-export.mjs --url "$TURSO_DATABASE_URL" --remote   # base vacía
node --env-file=.env.production.local scripts/migrate.mjs
node --env-file=.env.production.local scripts/rename-client-usernames.mjs "<usuario de Sites>=<usuario nuevo>" … --apply
node --env-file=.env.production.local scripts/import-clients.mjs clientes.csv
npm run db:upload-proofs                                                     # fotos de Sites a R2
node --env-file=.env.production.local scripts/create-admin.mjs --usuario <usuario> --nombre "<nombre>"
```

Los clientes entran escribiendo su usuario (una palabra en minúscula, sin espacios).
Las cuentas que llegan en la exportación de Sites conservan su usuario antiguo, que
puede tener espacios: el paso `rename-client-usernames.mjs` les pone el usuario nuevo
sin tocar su empresa, sus guías ni su contraseña. Sin `--apply` solo muestra lo que
haría; con `--csv clientes.csv` comprueba que las claves de ese archivo sigan abriendo
cada cuenta. Va antes de `import-clients.mjs`, para que este encuentre las cuentas ya
renombradas y no cree otra para la misma empresa. Los usuarios no se guardan en el
repositorio.

Todos se pueden repetir sin duplicar datos. Antes de cada despliegue que traiga
migraciones nuevas, ejecutar `node --env-file=.env.production.local scripts/migrate.mjs`.

## Scripts

- `npm run dev` / `npm run build` / `npm start`
- `npm test`: pruebas unitarias y de API (`tests/helpers/app.mjs` despacha a los Route Handlers).
- `npm run db:import-export`: carga la exportación de Sites en `local.db` (`--force` para reemplazarla).
- `npm run db:migrate`: aplica las migraciones pendientes de `drizzle/`.
- `npm run db:import-clients -- clientes.csv` (o `--from-env`, `--dry-run`): registra cuentas de clientes.
- `npm run admin:create -- --usuario x`: crea un administrador o le pone una contraseña nueva.
- `scripts/rename-client-usernames.mjs "actual=nuevo" … [--apply] [--csv clientes.csv]`: cambia usuarios de clientes conservando empresa, guías y contraseña.
- `npm run db:generate`: genera migraciones de Drizzle tras cambiar `db/schema.ts`.

## Datos privados

`datos_privados/` (exportación de producción y fotos), `.env*`, `local.db` y
`.local-bucket/` están en `.gitignore`. No subirlos al repositorio.

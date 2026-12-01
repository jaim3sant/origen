// Contraseñas de cuentas internas (administradores): PBKDF2-SHA256, mismo formato
// que usan las cuentas de clientes y choferes.
const encoder = new TextEncoder();
export const PASSWORD_ITERATIONS = 100000;

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string): Uint8Array<ArrayBuffer> => Uint8Array.from(hex.match(/.{2}/g) ?? [], (b) => parseInt(b, 16));

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  return toHex(new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256)));
}

export async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { passwordHash: await derive(password, salt, PASSWORD_ITERATIONS), passwordSalt: toHex(salt), passwordIterations: PASSWORD_ITERATIONS };
}

export function safeEqual(a: string, b: string) {
  let mismatch = a.length ^ b.length;
  for (let i = 0; i < Math.min(a.length, b.length); i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

export async function verifyPassword(password: string, stored: { password_hash: string; password_salt: string; password_iterations: number }) {
  return safeEqual(await derive(password, fromHex(stored.password_salt), stored.password_iterations), stored.password_hash);
}

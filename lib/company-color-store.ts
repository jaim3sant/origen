import { getRawDb } from "../db";
export async function readCompanyColors() {
  const { results } = await getRawDb().prepare("SELECT company_key, color FROM company_colors").all<{ company_key: string; color: string }>();
  return Object.fromEntries(results.map(row => [row.company_key, row.color]));
}

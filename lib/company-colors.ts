export const companyColorPalette = [
  { value: "#4ba3c7", label: "Azul" },
  { value: "#64b876", label: "Verde" },
  { value: "#ed4b9b", label: "Rosa" },
  { value: "#d9ac55", label: "Ámbar" },
  { value: "#a48bde", label: "Violeta" },
  { value: "#e98c76", label: "Coral" },
  { value: "#58bcb0", label: "Turquesa" },
  { value: "#e2d2b1", label: "Beige" },
] as const;
export function companyColorKey(company: string) {
  const key = company.trim().toLocaleLowerCase("es");
  return key === "wipala snacks" ? "wipala" : key;
}
export function defaultCompanyColor(company: string) {
  const key = companyColorKey(company);
  return key.includes("pink") ? "#ed4b9b" : key.includes("wipala") ? "#64b876" : "#4ba3c7";
}
export function isCompanyColor(value: unknown): value is string {
  return typeof value === "string" && companyColorPalette.some(c => c.value === value);
}
export function resolveCompanyColor(company: string, colors: Record<string, string>) {
  const color = colors[companyColorKey(company)];
  return isCompanyColor(color) ? color : defaultCompanyColor(company);
}

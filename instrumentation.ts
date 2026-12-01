export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { installRuntime } = await import("./lib/runtime");
    installRuntime();
  }
}

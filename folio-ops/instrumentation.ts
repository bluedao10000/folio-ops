export async function register() {
  // This positive check must surround the import so the Edge build can drop the Node dependency tree.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { registerNode } = await import("./src/server/workers");
    registerNode();
  }
}

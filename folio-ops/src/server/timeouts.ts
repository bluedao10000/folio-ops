// Magpie returns base64 images through the private tunnel. A slow transfer can
// outlast generation, and a turn still needs time to render and save the pack.
export function timeouts() {
  const gateway = process.env.OPS_DEMO !== "1" && Boolean(process.env.MAGPIE_BASE_URL?.trim());
  const imageMs = (gateway ? 15 : 3) * 60_000;
  const turnMs = imageMs + 120_000;
  return { imageMs, turnMs, leaseMs: turnMs + 60_000 };
}

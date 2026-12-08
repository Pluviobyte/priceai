/** Runs once when the server process starts. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startChannelWarmer } = await import("./lib/channel-warmer");
  startChannelWarmer();
}

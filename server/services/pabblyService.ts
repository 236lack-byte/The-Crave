export async function triggerPabbly(data: any): Promise<void> {
  const pabblyUrl = process.env.PABBLY_WEBHOOK_URL;
  if (!pabblyUrl) {
    return;
  }
  try {
    await fetch(pabblyUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    });
  } catch (err) {
    console.warn("[Pabbly] Outbound webhook note:", err);
  }
}

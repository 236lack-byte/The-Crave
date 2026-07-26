export async function fetchPostalCodeWithAI(addressQuery: string): Promise<string | null> {
  try {
    const response = await fetch("/api/postal-code", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ addressQuery })
    });

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    const data = await response.json();
    if (data.status === "success" && data.postalCode) {
      return data.postalCode;
    }
    return null;
  } catch (error) {
    console.error("AI Postal Code Fetch Error (Client API):", error);
    return null;
  }
}

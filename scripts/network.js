const SERVICE_ROOT = "/api";

export async function ingestFileBundle(threadId, file) {
  const formData = new FormData();
  formData.append("conversationId", threadId);
  formData.append("file", file);

  const response = await fetch(`${SERVICE_ROOT}/upload`, {
    method: "POST",
    body: formData,
  });

  return assertResponse(response);
}

export async function deliverPrompt(threadId, message) {
  const response = await fetch(`${SERVICE_ROOT}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId: threadId, message }),
  });

  return assertResponse(response);
}

async function assertResponse(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "Something went wrong.");
  }
  return data;
}

export function mintThreadId() {
  if (window.crypto?.randomUUID) {
    return window.crypto.randomUUID();
  }
  return `thread-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

const threadFeed = document.getElementById("thread-feed");
const spinner = document.getElementById("spinner");
const exchangeForm = document.getElementById("exchange-form");
const questionInput = document.getElementById("question-input");
const sendButton = exchangeForm?.querySelector("button");
const ingestStatus = document.getElementById("ingest-state");

function scrollFeed() {
  const container = threadFeed.parentElement;
  if (container) {
    container.scrollTop = container.scrollHeight;
  }
}

function writeEntry(content, tone = "guide", sources = []) {
  const li = document.createElement("li");
  li.className = `entry ${tone}`;
  li.innerHTML = scrub(content).replace(/\n/g, "<br>");

  if (sources.length) {
    const tray = document.createElement("div");
    tray.className = "sources";
    sources.forEach((source, index) => {
      const pill = document.createElement("span");
      pill.className = "source-pill";
      const file = source?.metadata?.filename ?? "Document";
      const chunk = source?.metadata?.chunk ?? index + 1;
      pill.innerText = `[${index + 1}] ${file} · chunk ${chunk}`;
      tray.appendChild(pill);
    });
    li.appendChild(tray);
  }

  threadFeed.appendChild(li);
  scrollFeed();
}

export function paintVisitorEntry(text) {
  writeEntry(text, "visitor");
}

export function paintGuideEntry(text, sources = []) {
  writeEntry(text, "guide", sources);
}

export function paintAlert(message) {
  writeEntry(`Alert: ${message}`, "alert");
}

export function toggleSpinner(isVisible) {
  spinner.classList.toggle("hidden", !isVisible);
}

export function setComposerAvailability(isEnabled) {
  exchangeForm.classList.toggle("disabled", !isEnabled);
  questionInput.disabled = !isEnabled;
  sendButton.disabled = !isEnabled;
  if (isEnabled) {
    questionInput.placeholder = "Ask something about your document...";
  }
}

export function updateIngestStatus(message) {
  ingestStatus.textContent = message;
}

function scrub(text) {
  const temp = document.createElement("div");
  temp.innerText = text;
  return temp.innerHTML;
}

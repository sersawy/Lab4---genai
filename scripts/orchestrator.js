import * as relay from "./network.js";
import * as panels from "./panels.js";
import { mintThreadId } from "./identifiers.js";

const workspaceState = {
  threadId: mintThreadId(),
  ready: false,
  ingesting: false,
};

const exchangeForm = document.getElementById("exchange-form");
const questionInput = document.getElementById("question-input");
const documentInput = document.getElementById("document-input");
const dropzone = document.getElementById("ingest-dropzone");

function resizeComposer(event) {
  const target = event.target;
  target.style.height = "auto";
  target.style.height = `${target.scrollHeight}px`;
}

async function queueFile(event) {
  const [file] = event.target.files ?? [];
  if (!file) return;
  await ingestDocument(file);
  event.target.value = "";
}

async function ingestDocument(file) {
  if (workspaceState.ingesting) return;

  workspaceState.ingesting = true;
  panels.updateIngestStatus(`Uploading ${file.name}...`);
  panels.setComposerAvailability(false);
  panels.toggleSpinner(true);

  try {
    const receipt = await relay.ingestFileBundle(workspaceState.threadId, file);
    workspaceState.ready = true;
    panels.updateIngestStatus(
      `Indexed ${receipt.chunks} slices from ${receipt.filename}. Ask your question.`
    );
    panels.paintGuideEntry(
      `Loaded **${receipt.filename}** into the vault with ${receipt.chunks} chunks. What should we inspect first?`
    );
    panels.setComposerAvailability(true);
  } catch (error) {
    console.error(error);
    panels.paintAlert(error.message);
    panels.updateIngestStatus("Upload failed. Try a PDF, TXT, MD, or JSON file under 10MB.");
  } finally {
    workspaceState.ingesting = false;
    panels.toggleSpinner(false);
  }
}

async function handleExchangeSubmit(event) {
  event.preventDefault();
  const prompt = questionInput.value.trim();
  if (!workspaceState.ready) {
    panels.paintAlert("Upload a document before starting a thread.");
    return;
  }
  if (!prompt) {
    return;
  }

  panels.paintVisitorEntry(prompt);
  questionInput.value = "";
  questionInput.style.height = "auto";
  panels.toggleSpinner(true);

  try {
    const reply = await relay.deliverPrompt(workspaceState.threadId, prompt);
    panels.paintGuideEntry(reply.answer, reply.sources);
  } catch (error) {
    console.error(error);
    panels.paintAlert(error.message);
  } finally {
    panels.toggleSpinner(false);
  }
}

function handleDrop(event) {
  event.preventDefault();
  dropzone?.classList.remove("dragover");
  const file = event.dataTransfer?.files?.[0];
  if (file) {
    ingestDocument(file);
  }
}

function boot() {
  exchangeForm.addEventListener("submit", handleExchangeSubmit);
  questionInput.addEventListener("input", resizeComposer);
  questionInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      exchangeForm.dispatchEvent(new Event("submit"));
    }
    if (event.key === "Escape") {
      questionInput.blur();
    }
  });

  documentInput.addEventListener("change", queueFile);

  dropzone?.addEventListener("dragover", (event) => {
    event.preventDefault();
    dropzone.classList.add("dragover");
  });
  dropzone?.addEventListener("dragleave", () =>
    dropzone.classList.remove("dragover")
  );
  dropzone?.addEventListener("drop", handleDrop);

  panels.setComposerAvailability(false);
}

boot();

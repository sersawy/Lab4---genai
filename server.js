import express from 'express';
import multer from 'multer';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { ChromaClient, OpenAIEmbeddingFunction } from 'chromadb';
import pdf from 'pdf-parse';
import { OpenAI } from 'openai';

dotenv.config();

const workspaceServer = express();
const ingestUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const SERVICE_PORT = process.env.PORT || 3000;
const VECTOR_HOST = process.env.CHROMA_URL || 'http://localhost:8000';
const COMPLETION_MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';
const EMBED_MODEL = process.env.OPENAI_EMBED_MODEL || 'text-embedding-3-small';

if (!process.env.OPENAI_API_KEY) {
  console.warn('[warn] OPENAI_API_KEY is not set. The API routes will fail until it is configured.');
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const openaiClient = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const chromaClient = new ChromaClient({ path: VECTOR_HOST });
const embeddingAdapter = new OpenAIEmbeddingFunction({
  openai_api_key: process.env.OPENAI_API_KEY,
  model: EMBED_MODEL,
});

const dialogLedger = new Map();

workspaceServer.use(express.json({ limit: '1mb' }));
workspaceServer.use(express.static(__dirname));

workspaceServer.post('/api/upload', ingestUpload.single('file'), async (req, res) => {
  try {
    const { conversationId: threadId } = req.body;
    if (!threadId) {
      return res.status(400).json({ error: 'conversationId is required.' });
    }

    if (!req.file) {
      return res.status(400).json({ error: 'Please attach a document.' });
    }

    const text = await pullTextFromAsset(req.file);
    if (!text.trim()) {
      return res.status(400).json({ error: 'The uploaded file was empty.' });
    }

    const chunks = segmentTextBlocks(text);
    if (!chunks.length) {
      return res.status(400).json({ error: 'Unable to create knowledge chunks from the file.' });
    }

    const collection = await resolveVectorCollection(threadId);

    await collection
      .delete({
        where: { conversationId: threadId },
      })
      .catch(() => undefined);

    const chunkIdentifiers = chunks.map((_, index) => `${threadId}-${Date.now()}-${index}`);
    const metadatas = chunks.map((_, index) => ({
      conversationId: threadId,
      filename: req.file.originalname,
      chunk: index + 1,
    }));

    await collection.add({
      ids: chunkIdentifiers,
      documents: chunks,
      metadatas,
    });

    dialogLedger.set(threadId, []);

    return res.json({
      message: `Loaded ${chunks.length} knowledge chunks from ${req.file.originalname}.`,
      chunks: chunks.length,
      filename: req.file.originalname,
    });
  } catch (error) {
    console.error('[upload]', error);
    return res.status(500).json({
      error: 'Failed to process the document.',
      details: error.message,
    });
  }
});

workspaceServer.post('/api/chat', async (req, res) => {
  try {
    const { conversationId: threadId, message } = req.body;
    if (!threadId || !message) {
      return res.status(400).json({ error: 'conversationId and message are required.' });
    }

    const collection = await resolveVectorCollection(threadId);
    const query = await collection.query({
      queryTexts: [message],
      nResults: Number(process.env.RETRIEVAL_K || 4),
    });

    const documents = query.documents?.[0] ?? [];
    const metadatas = query.metadatas?.[0] ?? [];

    if (!documents.length) {
      return res.status(400).json({
        error: 'No knowledge chunks found. Upload a document before asking a question.',
      });
    }

    const formattedContext = documents
      .map(
        (doc, index) =>
          `[${index + 1}] (${metadatas[index]?.filename ?? 'Document'} - chunk ${
            metadatas[index]?.chunk ?? index + 1
          })\n${doc}`
      )
      .join('\n\n');

    const history = dialogLedger.get(threadId) ?? [];
    const recentHistory = history.slice(-5);
    const historyText = recentHistory
      .map((turn) => `User: ${turn.user}\nAssistant: ${turn.assistant ?? 'No response recorded.'}`)
      .join('\n\n');

    const prompt = composeResponsePrompt({
      context: formattedContext,
      history: historyText,
      question: message,
    });

    const completion = await openaiClient.responses.create({
      model: COMPLETION_MODEL,
      input: [
        {
          role: 'system',
          content: [
            {
              type: 'input_text',
              text: "You are a retrieval-augmented assistant. Only answer using the provided context. If the answer is not present, say you don't have enough information.",
            },
          ],
        },
        {
          role: 'user',
          content: [{ type: 'input_text', text: prompt }],
        },
      ],
    });

    const answer = unwrapResponseText(completion);

    const newTurn = { user: message, assistant: answer };
    dialogLedger.set(threadId, [...history, newTurn]);

    return res.json({
      answer,
      sources: documents.map((doc, index) => ({
        id: query.ids?.[0]?.[index],
        metadata: metadatas[index],
        snippet: doc,
      })),
    });
  } catch (error) {
    console.error('[chat]', error);
    return res.status(500).json({
      error: 'Failed to generate a response.',
      details: error.message,
    });
  }
});

workspaceServer.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'portal.html'));
});

workspaceServer.use((_req, res) => {
  res.sendFile(path.join(__dirname, 'portal.html'));
});

workspaceServer.listen(SERVICE_PORT, () => {
  console.log(`Server listening on http://localhost:${SERVICE_PORT}`);
});

async function resolveVectorCollection(conversationId) {
  const collectionName = `chat_${conversationId}`.slice(0, 63);
  return chromaClient.getOrCreateCollection({
    name: collectionName,
    metadata: { conversationId },
    embeddingFunction: embeddingAdapter,
  });
}

async function pullTextFromAsset(file) {
  if (file.mimetype === 'application/pdf') {
    const parsed = await pdf(file.buffer);
    return parsed.text;
  }

  if (file.mimetype === 'text/plain' || file.mimetype === 'text/markdown' || file.mimetype === 'application/json') {
    return file.buffer.toString('utf8');
  }

  throw new Error('Unsupported file type. Please upload a PDF or text file.');
}

function segmentTextBlocks(text, chunkSize = 800, overlap = 80) {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];

  const words = cleaned.split(' ');
  const chunks = [];

  for (let i = 0; i < words.length; i += chunkSize - overlap) {
    const chunk = words
      .slice(i, i + chunkSize)
      .join(' ')
      .trim();
    if (chunk) {
      chunks.push(chunk);
    }
    if (i + chunkSize >= words.length) {
      break;
    }
  }

  return chunks;
}

function composeResponsePrompt({ context, history, question }) {
  return `You are answering questions about an uploaded document.

Context blocks:
${context}

Conversation so far:
${history || 'No prior turns.'}

User question:
${question}

Return concise answers, cite sources like [1] referencing the context block number.`;
}

function unwrapResponseText(response) {
  if (!response) return 'No response generated.';
  if (response.output?.length) {
    const text = response.output
      .map((block) =>
        block.content
          ?.map((item) => item.text ?? '')
          .join('')
          .trim()
      )
      .join('\n\n')
      .trim();
    if (text) {
      return text;
    }
  }

  if (Array.isArray(response.output_text) && response.output_text.length) {
    return response.output_text.join('\n\n').trim();
  }

  return "I couldn't derive a response from the model output.";
}

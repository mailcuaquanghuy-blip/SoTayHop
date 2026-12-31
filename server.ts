import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const NTFY_ENDPOINT = 'https://ntfy.sh';
const TOPIC_REGEX = /^[a-zA-Z0-9_-]{4,64}$/;
const TAG_REGEX = /^[a-zA-Z0-9_+-]{1,32}$/;

interface NtfyRequestBody {
  topic?: unknown;
  title?: unknown;
  message?: unknown;
  tags?: unknown;
  priority?: unknown;
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.post('/api/ntfy', async (req: Request, res: Response) => {
    const body = (req.body || {}) as NtfyRequestBody;

    const topic = typeof body.topic === 'string' ? body.topic.trim() : '';
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const message = typeof body.message === 'string' ? body.message.trim() : '';

    if (!TOPIC_REGEX.test(topic)) {
      res.status(400).json({
        error: 'ID ntfy không hợp lệ (4–64 ký tự chữ, số, dấu - hoặc _).',
      });
      return;
    }

    if (!message || message.length > 4000) {
      res.status(400).json({
        error: 'Nội dung thông báo không hợp lệ hoặc quá dài.',
      });
      return;
    }

    if (title.length > 200) {
      res.status(400).json({
        error: 'Tiêu đề thông báo quá dài.',
      });
      return;
    }

    const payload: Record<string, unknown> = {
      topic,
      message,
    };

    if (title) {
      payload.title = title;
    }

    if (Array.isArray(body.tags)) {
      const validTags = body.tags
        .filter((t): t is string => typeof t === 'string' && TAG_REGEX.test(t.trim()))
        .slice(0, 10)
        .map((t) => t.trim());
      if (validTags.length > 0) {
        payload.tags = validTags;
      }
    }

    if (
      typeof body.priority === 'number' &&
      Number.isInteger(body.priority) &&
      body.priority >= 1 &&
      body.priority <= 5
    ) {
      payload.priority = body.priority;
    }

    try {
      const upstream = await fetch(NTFY_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10000),
      });

      const responseText = await upstream.text();

      if (!upstream.ok) {
        res.status(upstream.status).json({
          error: `ntfy trả về lỗi (${upstream.status}).`,
          detail: responseText.slice(0, 300),
        });
        return;
      }

      try {
        res.status(200).json(JSON.parse(responseText));
      } catch {
        res.status(200).json({ ok: true });
      }
    } catch (err) {
      const messageText =
        err instanceof Error ? err.message : 'Không thể kết nối tới ntfy.sh';
      res.status(502).json({
        error: `Lỗi kết nối tới máy chủ ntfy: ${messageText}`,
      });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.use((req: Request, res: Response, next) => {
        if (req.method === 'GET' && !req.path.startsWith('/api/')) {
          res.sendFile(path.join(distPath, 'index.html'));
          return;
        }
        next();
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

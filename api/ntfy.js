const NTFY_ENDPOINT = 'https://ntfy.sh';
const TOPIC_REGEX = /^[a-zA-Z0-9_-]{4,64}$/;
const TAG_REGEX = /^[a-zA-Z0-9_+-]{1,32}$/;

function parseBody(body) {
  if (!body) return {};
  if (typeof body === 'string') {
    try {
      return JSON.parse(body);
    } catch {
      return {};
    }
  }
  return body;
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  const body = parseBody(req.body);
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

  const payload = {
    topic,
    message,
  };

  if (title) {
    payload.title = title;
  }

  if (Array.isArray(body.tags)) {
    const validTags = body.tags
      .filter((t) => typeof t === 'string' && TAG_REGEX.test(t.trim()))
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
}

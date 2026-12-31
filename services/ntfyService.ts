import { GameState, RoundScores } from '../types';

export const NTFY_STORAGE_KEY = 'meeting-ntfy-config-v1';
export const NTFY_SERVER_HOST = 'ntfy.sh';

export interface NtfyConfig {
  topic: string;
  autoSend: boolean;
}

export interface NtfySendPayload {
  topic: string;
  title: string;
  message: string;
  tags?: string[];
  priority?: 1 | 2 | 3 | 4 | 5;
}

export function generateNtfyTopic(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let suffix = '';

  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(10);
    crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length; i++) {
      suffix += chars[bytes[i] % chars.length];
    }
  } else {
    for (let i = 0; i < 10; i++) {
      suffix += chars[Math.floor(Math.random() * chars.length)];
    }
  }

  return `sotayhop-${suffix}`;
}

export function sanitizeNtfyTopic(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 64);
}

export function isValidNtfyTopic(topic: string): boolean {
  return /^[a-zA-Z0-9_-]{4,64}$/.test(topic);
}

export function loadNtfyConfig(): NtfyConfig | null {
  try {
    const raw = localStorage.getItem(NTFY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<NtfyConfig>;
    if (typeof parsed.topic === 'string' && isValidNtfyTopic(parsed.topic)) {
      return {
        topic: parsed.topic,
        autoSend: parsed.autoSend !== false,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveNtfyConfig(config: NtfyConfig): void {
  localStorage.setItem(NTFY_STORAGE_KEY, JSON.stringify(config));
}

export function ensureNtfyConfig(): NtfyConfig {
  const existing = loadNtfyConfig();
  if (existing) return existing;

  const created: NtfyConfig = {
    topic: generateNtfyTopic(),
    autoSend: true,
  };
  saveNtfyConfig(created);
  return created;
}

export function getNtfyAppUrl(topic: string): string {
  return `ntfy://${NTFY_SERVER_HOST}/${encodeURIComponent(topic)}`;
}

export function getNtfyWebUrl(topic: string): string {
  return `https://${NTFY_SERVER_HOST}/${encodeURIComponent(topic)}`;
}

function formatSigned(value: number): string {
  if (value > 0) return `+${value}`;
  return `${value}`;
}

function rankBadge(index: number): string {
  if (index === 0) return '🥇';
  if (index === 1) return '🥈';
  if (index === 2) return '🥉';
  return `${index + 1}.`;
}

export function formatRoundNotification(
  game: GameState,
  roundIndex: number,
  roundScores: RoundScores,
  isEdit = false
): Omit<NtfySendPayload, 'topic'> {
  const sorted = [...game.players].sort((a, b) => b.totalScore - a.totalScore);
  const lines = sorted.map((player, idx) => {
    const delta =
      typeof roundScores[player.id] === 'number'
        ? roundScores[player.id]
        : player.history[roundIndex] || 0;
    return `${rankBadge(idx)} ${player.name}: ${formatSigned(delta)} (Tổng: ${formatSigned(player.totalScore)})`;
  });

  const roundNumber = roundIndex + 1;
  const header = isEdit
    ? `Đã cập nhật điểm Phiên ${roundNumber} — Tổng điểm hiện tại:`
    : `Kết quả sau Phiên ${roundNumber} (tất cả thành viên):`;

  return {
    title: isEdit
      ? `Cập nhật ${game.gameName} - Phiên ${roundNumber}`
      : `${game.gameName} - Phiên ${roundNumber}`,
    message: `${header}\n${lines.join('\n')}`,
    tags: isEdit ? ['pencil2'] : ['bar_chart'],
    priority: 3,
  };
}

export function formatCurrentStandingsNotification(
  game: GameState
): Omit<NtfySendPayload, 'topic'> {
  const sorted = [...game.players].sort((a, b) => b.totalScore - a.totalScore);
  const lines = sorted.map(
    (player, idx) => `${rankBadge(idx)} ${player.name}: ${formatSigned(player.totalScore)}`
  );

  return {
    title: `Bảng điểm ${game.gameName} (${game.rounds} phiên)`,
    message: `Điểm hiện tại của tất cả thành viên:\n${lines.join('\n')}`,
    tags: ['clipboard'],
    priority: 3,
  };
}

export function formatFinishNotification(
  game: GameState
): Omit<NtfySendPayload, 'topic'> {
  const sorted = [...game.players].sort((a, b) => b.totalScore - a.totalScore);
  const lines = sorted.map(
    (player, idx) => `${rankBadge(idx)} ${player.name}: ${formatSigned(player.totalScore)}`
  );

  return {
    title: `Tan họp: ${game.gameName} (${game.rounds} phiên)`,
    message: `Tổng kết cuối buổi:\n${lines.join('\n')}`,
    tags: ['checkered_flag', 'trophy'],
    priority: 4,
  };
}

export async function sendNtfyMessage(payload: NtfySendPayload): Promise<void> {
  if (!isValidNtfyTopic(payload.topic)) {
    throw new Error('ID ntfy không hợp lệ (cần 4–64 ký tự chữ, số, dấu - hoặc _).');
  }

  const res = await fetch('/api/ntfy', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    if (res.status === 404 || res.status === 405) {
      throw new Error(
        'Máy chủ chưa có API gửi ntfy (/api/ntfy). Vui lòng deploy lại bản mới nhất lên Vercel (kèm thư mục api/ntfy.js).'
      );
    }

    let errText = `Không thể gửi thông báo (HTTP ${res.status}).`;
    try {
      const data = await res.json();
      if (data && typeof data.error === 'string') {
        errText = data.error;
      }
    } catch {
      // ignore non-json error body
    }
    throw new Error(errText);
  }
}

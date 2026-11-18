import { doc, getDoc, getDocFromServer, setDoc, getDocs, collection, deleteDoc, onSnapshot } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { GameState } from '../types';

// Helper to generate clean, memorable 6-character key (e.g., HOP-8921)
export function generateMeetingKey(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `HOP-${num}`;
}

// Format key cleanly (uppercase, trim)
export function cleanKey(key: string): string {
  return key.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

// Ensure every player's totalScore matches their round history sum
export function normalizeGameScores(game: GameState): GameState {
  if (!game || !Array.isArray(game.players)) return game;
  const normalizedPlayers = game.players.map(p => {
    const history = Array.isArray(p.history) ? p.history : [];
    const computedTotal = history.reduce((sum, val) => sum + (Number(val) || 0), 0);
    return {
      ...p,
      history,
      totalScore: computedTotal,
    };
  });
  return {
    ...game,
    players: normalizedPlayers,
  };
}

/**
 * 1. CLOUD STORAGE PER ACCOUNT:
 * Saves a game to the user's isolated private repository:
 * Path: /user_data/{username}/sessions/{sessionId}
 */
export async function syncSessionToCloud(username: string, game: GameState): Promise<void> {
  const sessionId = game.id || `session-${Date.now()}`;
  const cleanUsername = username.trim().toLowerCase();
  const path = `user_data/${cleanUsername}/sessions/${sessionId}`;

  const normalizedGame = normalizeGameScores({
    ...game,
    id: sessionId,
    updatedAt: game.updatedAt || new Date().toISOString(),
  });

  const payload = {
    id: sessionId,
    ownerUsername: cleanUsername,
    gameName: normalizedGame.gameName || 'Phiên họp',
    meetingKey: normalizedGame.meetingKey || '',
    rounds: normalizedGame.rounds || 0,
    playersCount: normalizedGame.players?.length || 0,
    gameStateJson: JSON.stringify(normalizedGame),
    updatedAt: normalizedGame.updatedAt,
  };

  try {
    await setDoc(doc(db, 'user_data', cleanUsername, 'sessions', sessionId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

/**
 * Sync multiple local sessions to the account's private cloud repository
 */
export async function syncMultipleSessionsToCloud(username: string, games: GameState[]): Promise<number> {
  let count = 0;
  for (const game of games) {
    if (game) {
      await syncSessionToCloud(username, game);
      count++;
    }
  }
  return count;
}

/**
 * Get all sessions stored in the account's private cloud repository
 */
export async function getUserCloudSessions(username: string): Promise<GameState[]> {
  const cleanUsername = username.trim().toLowerCase();
  const path = `user_data/${cleanUsername}/sessions`;

  try {
    const snap = await getDocs(collection(db, 'user_data', cleanUsername, 'sessions'));
    const games: GameState[] = [];
    snap.forEach(d => {
      const data = d.data();
      if (data.gameStateJson) {
        try {
          const parsed = normalizeGameScores(JSON.parse(data.gameStateJson));
          games.push(parsed);
        } catch {
          // ignore corrupted json
        }
      }
    });
    // Sort by latest update or date
    games.sort((a, b) => {
      const timeA = new Date(a.updatedAt || a.date || 0).getTime();
      const timeB = new Date(b.updatedAt || b.date || 0).getTime();
      return timeB - timeA;
    });
    return games;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return [];
  }
}

/**
 * Delete a session from account's private cloud repository
 */
export async function deleteUserCloudSession(username: string, sessionId: string): Promise<void> {
  const cleanUsername = username.trim().toLowerCase();
  const path = `user_data/${cleanUsername}/sessions/${sessionId}`;
  try {
    await deleteDoc(doc(db, 'user_data', cleanUsername, 'sessions', sessionId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

/**
 * 2. MEETING TRANSFER KEY:
 * Save or publish a meeting session with its key to /meeting_keys/{key}
 * so any device can load and continue this session!
 */
export async function publishMeetingKey(meetingKey: string, game: GameState, ownerUsername?: string): Promise<string> {
  const key = cleanKey(meetingKey);
  if (!key || key.length < 4) {
    throw new Error('Key cuộc họp phải có ít nhất 4 ký tự.');
  }

  const now = game.updatedAt || new Date().toISOString();
  const updatedGame = normalizeGameScores({
    ...game,
    meetingKey: key,
    updatedAt: now,
  });

  const path = `meeting_keys/${key}`;
  const payload = {
    meetingKey: key,
    gameName: updatedGame.gameName || 'Phiên họp',
    ownerUsername: ownerUsername || 'guest',
    rounds: updatedGame.rounds || 0,
    gameStateJson: JSON.stringify(updatedGame),
    updatedAt: now,
  };

  try {
    await setDoc(doc(db, 'meeting_keys', key), payload);
    return key;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
    throw err;
  }
}

/**
 * Look up and download the latest meeting session using its key from any device
 */
export async function loadMeetingByKey(meetingKey: string): Promise<GameState> {
  const key = cleanKey(meetingKey);
  if (!key) {
    throw new Error('Vui lòng nhập mã key cuộc họp.');
  }

  const path = `meeting_keys/${key}`;
  const docRef = doc(db, 'meeting_keys', key);
  let snap;
  try {
    // Prefer fresh server fetch to avoid stale cache when joining via key
    try {
      snap = await getDocFromServer(docRef);
    } catch {
      snap = await getDoc(docRef);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
    throw err;
  }

  if (!snap || !snap.exists()) {
    throw new Error(`Không tìm thấy cuộc họp nào với mã "${key}". Vui lòng kiểm tra lại.`);
  }

  const data = snap.data();
  if (!data.gameStateJson) {
    throw new Error('Dữ liệu cuộc họp này bị lỗi hoặc không đầy đủ.');
  }

  try {
    const game: GameState = normalizeGameScores(JSON.parse(data.gameStateJson));
    return {
      ...game,
      meetingKey: key,
      updatedAt: data.updatedAt || game.updatedAt,
    };
  } catch {
    throw new Error('Không thể phân tích dữ liệu cuộc họp.');
  }
}

/**
 * Subscribe to real-time updates for a shared meeting key
 */
export function subscribeToMeetingKey(
  meetingKey: string,
  onUpdate: (game: GameState) => void,
  onError?: (error: Error) => void
): () => void {
  const key = cleanKey(meetingKey);
  if (!key) return () => {};

  const path = `meeting_keys/${key}`;
  const docRef = doc(db, 'meeting_keys', key);

  return onSnapshot(
    docRef,
    (snapshot) => {
      // Skip purely local optimistic echoes
      if (snapshot.metadata.hasPendingWrites) return;
      if (!snapshot.exists()) return;

      const data = snapshot.data();
      if (!data?.gameStateJson) return;

      try {
        const parsed = normalizeGameScores(JSON.parse(data.gameStateJson));
        onUpdate({
          ...parsed,
          meetingKey: key,
          updatedAt: data.updatedAt || parsed.updatedAt,
        });
      } catch (e) {
        console.error('Failed to parse real-time meeting update', e);
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrappedErr) {
        if (onError && wrappedErr instanceof Error) {
          onError(wrappedErr);
        }
      }
    }
  );
}

import React, { useState, useEffect, useRef } from 'react';
import { Plus, History, LogOut, UserPlus, Briefcase, Bell, Check, AlertCircle, RefreshCw } from 'lucide-react';
import { Player, GameState, RoundScores } from './types';
import { GameSetup } from './components/GameSetup';
import { PlayerCard } from './components/PlayerCard';
import { RoundInputModal } from './components/RoundInputModal';
import { HistoryDrawer } from './components/HistoryDrawer';
import { HomeScreen } from './components/HomeScreen';
import { HistoryScreen } from './components/HistoryScreen';
import { AddPlayerModal } from './components/AddPlayerModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { NtfyModal } from './components/NtfyModal';
import {
  NtfyConfig,
  loadNtfyConfig,
  saveNtfyConfig,
  ensureNtfyConfig,
  sendNtfyMessage,
  formatRoundNotification,
  formatFinishNotification,
} from './services/ntfyService';

const generateId = () => Math.random().toString(36).substr(2, 9);

const STORAGE_KEY = 'meeting-score-app-v2';
const HISTORY_KEY = 'meeting-history-v2';
const PARTICIPATION_KEY = 'meeting-participating-players';

type ViewState = 'HOME' | 'SETUP' | 'GAME' | 'HISTORY_VIEW';

interface EditingRoundState {
  gameId: string;
  roundIndex: number;
  initialScores: RoundScores;
}

interface NtfyToastState {
  type: 'sending' | 'sent' | 'error';
  text: string;
}

function normalizeGameScores(game: GameState): GameState {
  if (!game || !Array.isArray(game.players)) return game;
  return {
    ...game,
    players: game.players.map((p) => {
      const history = Array.isArray(p.history) ? p.history : [];
      const totalScore = history.reduce((sum, val) => sum + (Number(val) || 0), 0);
      return { ...p, history, totalScore };
    }),
  };
}

const App: React.FC = () => {
  const [view, setView] = useState<ViewState>('HOME');

  // --- ntfy Notification State ---
  const [ntfyConfig, setNtfyConfig] = useState<NtfyConfig | null>(() => loadNtfyConfig());
  const [isNtfyModalOpen, setIsNtfyModalOpen] = useState(false);
  const [ntfyToast, setNtfyToast] = useState<NtfyToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // --- Game State (localStorage only) ---
  const [activeGame, setActiveGame] = useState<GameState | null>(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        return normalizeGameScores(JSON.parse(saved));
      } catch (e) {
        console.error('Failed to parse saved game', e);
      }
    }
    return null;
  });

  const [history, setHistory] = useState<GameState[]>(() => {
    const saved = localStorage.getItem(HISTORY_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        return Array.isArray(parsed) ? parsed.map(normalizeGameScores) : [];
      } catch (e) {
        console.error('Failed to parse history', e);
      }
    }
    return [];
  });

  const [participatingPlayerIds, setParticipatingPlayerIds] = useState<string[]>(() => {
    const saved = localStorage.getItem(PARTICIPATION_KEY);
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        console.error('Failed to parse participation', e);
      }
    }
    return [];
  });

  const [isInputModalOpen, setIsInputModalOpen] = useState(false);
  const [isHistoryDrawerOpen, setIsHistoryDrawerOpen] = useState(false);
  const [isAddPlayerModalOpen, setIsAddPlayerModalOpen] = useState(false);
  const [editingRound, setEditingRound] = useState<EditingRoundState | null>(null);

  // --- Effects ---
  useEffect(() => {
    if (activeGame) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(activeGame));
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  }, [activeGame]);

  useEffect(() => {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  }, [history]);

  useEffect(() => {
    if (participatingPlayerIds.length > 0) {
      localStorage.setItem(PARTICIPATION_KEY, JSON.stringify(participatingPlayerIds));
    } else {
      localStorage.removeItem(PARTICIPATION_KEY);
    }
  }, [participatingPlayerIds]);

  useEffect(() => {
    if (activeGame && participatingPlayerIds.length === 0) {
      setParticipatingPlayerIds(activeGame.players.map((p) => p.id));
    } else if (activeGame) {
      const validIds = participatingPlayerIds.filter((id) =>
        activeGame.players.some((p) => p.id === id)
      );
      if (validIds.length !== participatingPlayerIds.length) {
        setParticipatingPlayerIds(
          validIds.length > 0 ? validIds : activeGame.players.map((p) => p.id)
        );
      }
    }
  }, [activeGame]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // --- ntfy Helpers ---
  const showToast = (toast: NtfyToastState, durationMs = 3000) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setNtfyToast(toast);
    if (durationMs > 0) {
      toastTimerRef.current = window.setTimeout(() => {
        setNtfyToast(null);
      }, durationMs);
    }
  };

  const handleOpenNtfy = () => {
    const config = ensureNtfyConfig();
    setNtfyConfig(config);
    setIsNtfyModalOpen(true);
  };

  const handleUpdateNtfyConfig = (next: NtfyConfig) => {
    saveNtfyConfig(next);
    setNtfyConfig(next);
  };

  const notifyNtfy = async (payload: Omit<Parameters<typeof sendNtfyMessage>[0], 'topic'>) => {
    if (!ntfyConfig?.topic || !ntfyConfig.autoSend) return;
    showToast({ type: 'sending', text: 'Đang gửi báo điểm ntfy...' }, 0);
    try {
      await sendNtfyMessage({
        topic: ntfyConfig.topic,
        ...payload,
      });
      showToast({ type: 'sent', text: 'Đã báo kết quả về ntfy' }, 2800);
    } catch (err) {
      console.error('Failed to send ntfy notification:', err);
      const errMsg = err instanceof Error ? err.message : 'Không gửi được ntfy';
      showToast({ type: 'error', text: errMsg }, 5000);
    }
  };

  // --- Actions ---
  const handleStartGame = (names: string[]) => {
    const newPlayers: Player[] = names.map((name) => ({
      id: generateId(),
      name,
      totalScore: 0,
      history: [],
    }));

    const funNames = [
      'Họp Giao Ban',
      'Daily Standup',
      'Chém Gió Hội',
      'Brainstorm Căng Não',
      'Tổng Kết Tuần',
      'Họp Chiến Lược',
      'Trà Chiều & Deadline',
    ];
    const randomName = funNames[Math.floor(Math.random() * funNames.length)];

    const newGame: GameState = {
      id: generateId(),
      players: newPlayers,
      rounds: 0,
      gameName: randomName,
      isActive: true,
      date: new Date().toISOString(),
      roundDates: [],
    };

    setParticipatingPlayerIds(newPlayers.map((p) => p.id));
    setActiveGame(newGame);
    setView('GAME');
  };

  const handleFinishGame = () => {
    if (window.confirm('Tan họp rồi hả? Lưu biên bản nhé?')) {
      if (activeGame) {
        const finishedGame = normalizeGameScores({
          ...activeGame,
          isActive: false,
          date: new Date().toISOString(),
        });

        if (finishedGame.rounds > 0) {
          void notifyNtfy(formatFinishNotification(finishedGame));
        }

        setHistory((prev) => [finishedGame, ...prev.filter((g) => g.id !== finishedGame.id)]);
        setActiveGame(null);
        setView('HOME');
      }
    }
  };

  const handleRestoreGame = (game: GameState) => {
    const normalized = normalizeGameScores({
      ...game,
      isActive: true,
      date: new Date().toISOString(),
    });

    if (activeGame) {
      if (
        !window.confirm(
          'Đang có cuộc họp dở dang. Bạn có muốn lưu lại và chuyển sang cuộc họp cũ không?'
        )
      ) {
        return;
      }
      const savedCurrent = normalizeGameScores({
        ...activeGame,
        isActive: false,
        date: new Date().toISOString(),
      });
      setHistory((prev) => [
        savedCurrent,
        ...prev.filter((g) => g.id !== savedCurrent.id && g.id !== normalized.id),
      ]);
    } else {
      setHistory((prev) => prev.filter((g) => g.id !== normalized.id));
    }

    setParticipatingPlayerIds(normalized.players.map((p) => p.id));
    setActiveGame(normalized);
    setView('GAME');
  };

  const handleAddPlayer = (name: string) => {
    if (!activeGame) return;

    const newPlayerId = generateId();
    setParticipatingPlayerIds((prev) => (prev.includes(newPlayerId) ? prev : [...prev, newPlayerId]));

    setActiveGame((prev) => {
      if (!prev) return null;
      const newPlayer: Player = {
        id: newPlayerId,
        name,
        totalScore: 0,
        history: new Array(prev.rounds).fill(0),
      };
      return {
        ...prev,
        players: [...prev.players, newPlayer],
      };
    });
  };

  const handleDeletePlayer = (playerId: string) => {
    if (!activeGame) return;
    setActiveGame((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        players: prev.players.filter((p) => p.id !== playerId),
      };
    });
    setParticipatingPlayerIds((prev) => prev.filter((id) => id !== playerId));
  };

  const handleTransferScore = (fromPlayerId: string, toPlayerId: string) => {
    if (!activeGame) return;
    const fromPlayer = activeGame.players.find((p) => p.id === fromPlayerId);
    if (!fromPlayer) return;

    setActiveGame((prev) => {
      if (!prev) return null;
      const updatedPlayers = prev.players
        .map((p) => {
          if (p.id === toPlayerId) {
            const newHistory = p.history.map((score, idx) => score + (fromPlayer.history[idx] || 0));
            return {
              ...p,
              history: newHistory,
              totalScore: newHistory.reduce((sum, val) => sum + (Number(val) || 0), 0),
            };
          }
          return p;
        })
        .filter((p) => p.id !== fromPlayerId);

      return {
        ...prev,
        players: updatedPlayers,
      };
    });
    setParticipatingPlayerIds((prev) => prev.filter((id) => id !== fromPlayerId));
  };

  const updateGameRound = (game: GameState, roundIndex: number, newScores: RoundScores): GameState => {
    const updatedPlayers = game.players.map((player) => {
      const newHistory = [...player.history];
      while (newHistory.length <= roundIndex) {
        newHistory.push(0);
      }
      newHistory[roundIndex] = newScores[player.id] || 0;
      const newTotal = newHistory.reduce((sum, score) => sum + (Number(score) || 0), 0);
      return {
        ...player,
        history: newHistory,
        totalScore: newTotal,
      };
    });
    return {
      ...game,
      players: updatedPlayers,
    };
  };

  const handleSaveRound = async (scores: RoundScores) => {
    // Scenario 1: Editing an existing round
    if (editingRound) {
      const { gameId, roundIndex } = editingRound;

      if (activeGame && activeGame.id === gameId) {
        const nextGame = updateGameRound(activeGame, roundIndex, scores);
        setActiveGame(nextGame);
        void notifyNtfy(formatRoundNotification(nextGame, roundIndex, scores, true));
      } else {
        setHistory((prev) =>
          prev.map((g) => (g.id === gameId ? updateGameRound(g, roundIndex, scores) : g))
        );
      }
      setEditingRound(null);
      setIsInputModalOpen(false);
      return;
    }

    // Scenario 2: Adding a new round to active game
    if (!activeGame) return;

    const now = new Date().toISOString();
    const updatedPlayers = activeGame.players.map((player) => {
      const score = scores[player.id] || 0;
      const newHistory = [...player.history, score];
      const newTotal = newHistory.reduce((sum, val) => sum + (Number(val) || 0), 0);
      return {
        ...player,
        history: newHistory,
        totalScore: newTotal,
      };
    });

    const nextGame: GameState = {
      ...activeGame,
      players: updatedPlayers,
      rounds: activeGame.rounds + 1,
      roundDates: [...(activeGame.roundDates || []), now],
    };

    setActiveGame(nextGame);
    setIsInputModalOpen(false);

    // Send results of all players after adding this round to ntfy
    void notifyNtfy(formatRoundNotification(nextGame, nextGame.rounds - 1, scores, false));
  };

  const initiateEditRound = (gameId: string, roundIndex: number, currentScores: RoundScores) => {
    setEditingRound({
      gameId,
      roundIndex,
      initialScores: currentScores,
    });
    setIsInputModalOpen(true);
  };

  const deleteLastRound = () => {
    if (!activeGame || activeGame.rounds === 0) return;

    setActiveGame((prev) => {
      if (!prev) return null;
      const updatedPlayers = prev.players.map((player) => {
        const newHistory = [...player.history];
        newHistory.pop();
        const newTotal = newHistory.reduce((sum, val) => sum + (Number(val) || 0), 0);
        return {
          ...player,
          history: newHistory,
          totalScore: newTotal,
        };
      });

      const newRoundDates = prev.roundDates ? [...prev.roundDates] : [];
      newRoundDates.pop();

      return {
        ...prev,
        players: updatedPlayers,
        rounds: prev.rounds - 1,
        roundDates: newRoundDates,
      };
    });
    setIsHistoryDrawerOpen(false);
  };

  const clearAllHistory = () => {
    setHistory([]);
    setView('HOME');
  };

  const toggleParticipation = (playerId: string) => {
    setParticipatingPlayerIds((prev) => {
      if (prev.includes(playerId)) {
        if (prev.length <= 1) return prev;
        return prev.filter((id) => id !== playerId);
      }
      return [...prev, playerId];
    });
  };

  let playersForModal: Player[] = [];
  if (editingRound) {
    if (activeGame && activeGame.id === editingRound.gameId) {
      playersForModal = activeGame.players;
    } else {
      const histGame = history.find((g) => g.id === editingRound.gameId);
      if (histGame) playersForModal = histGame.players;
    }
  } else if (activeGame) {
    playersForModal = activeGame.players;
  }

  const renderNtfyToast = () => {
    if (!ntfyToast) return null;
    return (
      <div className="fixed top-20 left-1/2 -translate-x-1/2 z-40 pointer-events-none px-4 w-full max-w-sm flex justify-center">
        <div
          className={`px-3.5 py-2 rounded-2xl text-xs font-black shadow-lg flex items-center gap-1.5 border text-center ${
            ntfyToast.type === 'sent'
              ? 'bg-emerald-600 text-white border-emerald-500'
              : ntfyToast.type === 'error'
              ? 'bg-red-600 text-white border-red-500'
              : 'bg-slate-800 text-white border-slate-700'
          }`}
        >
          {ntfyToast.type === 'sending' && <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />}
          {ntfyToast.type === 'sent' && <Check className="w-3.5 h-3.5 stroke-[3] shrink-0" />}
          {ntfyToast.type === 'error' && <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
          <span>{ntfyToast.text}</span>
        </div>
      </div>
    );
  };

  const renderNtfyModal = () =>
    ntfyConfig ? (
      <NtfyModal
        isOpen={isNtfyModalOpen}
        onClose={() => setIsNtfyModalOpen(false)}
        config={ntfyConfig}
        onUpdateConfig={handleUpdateNtfyConfig}
        activeGame={activeGame}
      />
    ) : null;

  // --- Render Views ---
  if (view === 'HOME') {
    return (
      <>
        <OfflineIndicator />
        {renderNtfyToast()}
        <HomeScreen
          activeGame={activeGame}
          ntfyConfig={ntfyConfig}
          onNewGame={() => setView('SETUP')}
          onContinue={() => setView('GAME')}
          onViewHistory={() => setView('HISTORY_VIEW')}
          onOpenNtfy={handleOpenNtfy}
        />
        {renderNtfyModal()}
      </>
    );
  }

  if (view === 'HISTORY_VIEW') {
    return (
      <>
        <OfflineIndicator />
        {renderNtfyToast()}
        <HistoryScreen
          history={history}
          onBack={() => setView('HOME')}
          onClearHistory={clearAllHistory}
          onRestore={handleRestoreGame}
          onEditRound={initiateEditRound}
        />
        <RoundInputModal
          isOpen={isInputModalOpen}
          onClose={() => {
            setIsInputModalOpen(false);
            setEditingRound(null);
          }}
          players={playersForModal}
          onSubmit={handleSaveRound}
          initialScores={editingRound?.initialScores}
          participatingPlayerIds={participatingPlayerIds}
          onToggleParticipation={toggleParticipation}
        />
      </>
    );
  }

  if (view === 'SETUP') {
    return (
      <>
        <OfflineIndicator />
        <GameSetup onStartGame={handleStartGame} onBack={() => setView('HOME')} />
      </>
    );
  }

  // GAME VIEW
  if (!activeGame) {
    setView('HOME');
    return null;
  }

  const sortedByScore = [...activeGame.players].sort((a, b) => b.totalScore - a.totalScore);
  const maxScore = sortedByScore[0]?.totalScore;
  const minScore = sortedByScore[sortedByScore.length - 1]?.totalScore;
  const ntfyActive = Boolean(ntfyConfig?.topic && ntfyConfig.autoSend);

  return (
    <div className="min-h-screen bg-sky-50 text-slate-800 pb-32">
      <OfflineIndicator />
      {renderNtfyToast()}

      {/* Header */}
      <header className="sticky top-0 z-30 bg-white/80 backdrop-blur-xl border-b border-slate-100 px-4 py-3 flex items-center justify-between shadow-sm">
        <div className="flex flex-col min-w-0 pr-2">
          <h1 className="font-black text-base sm:text-lg text-slate-800 leading-tight flex items-center gap-1.5 truncate">
            <Briefcase className="w-4 h-4 sm:w-5 sm:h-5 text-sky-500 shrink-0" />
            <span className="truncate">{activeGame.gameName}</span>
          </h1>
          <div className="flex items-center gap-2 text-xs font-bold text-slate-400 uppercase tracking-wider ml-5 sm:ml-6 mt-0.5">
            <span>Phiên {activeGame.rounds}</span>
            {ntfyActive && (
              <span className="text-[10px] bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded-md font-black inline-flex items-center gap-1 normal-case">
                <Bell className="w-2.5 h-2.5" />
                ntfy
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* ntfy notification button */}
          <button
            onClick={handleOpenNtfy}
            className={`p-2 sm:p-2.5 rounded-2xl border transition-colors shadow-2xs ${
              ntfyActive
                ? 'bg-emerald-50 text-emerald-600 border-emerald-200 hover:bg-emerald-100'
                : 'bg-white text-slate-500 border-slate-200 hover:bg-emerald-50 hover:text-emerald-600'
            }`}
            title="Cài đặt báo tin qua ntfy"
          >
            <Bell className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>

          {/* Add player */}
          <button
            onClick={() => setIsAddPlayerModalOpen(true)}
            className="p-2 sm:p-2.5 rounded-2xl bg-white text-slate-500 border border-slate-200 hover:bg-sky-50 hover:text-sky-600 transition-colors shadow-2xs"
            title="Thêm thành viên"
          >
            <UserPlus className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>

          {/* History */}
          <button
            onClick={() => setIsHistoryDrawerOpen(true)}
            className="p-2 sm:p-2.5 rounded-2xl bg-white text-slate-500 border border-slate-200 hover:bg-sky-50 hover:text-sky-600 transition-colors shadow-2xs"
            title="Lịch sử phiên"
          >
            <History className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>

          <div className="w-px h-7 bg-slate-200 mx-0.5"></div>

          {/* Finish */}
          <button
            onClick={handleFinishGame}
            className="p-2 sm:p-2.5 rounded-2xl bg-red-50 text-red-500 hover:bg-red-100 transition-colors shadow-2xs"
            title="Tan họp"
          >
            <LogOut className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
        </div>
      </header>

      {/* Main Grid */}
      <main className="p-4 space-y-6">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {sortedByScore.map((player) => {
            const rank = sortedByScore.findIndex((p) => p.id === player.id) + 1;
            const isWinner = player.totalScore === maxScore && activeGame.rounds > 0;
            const isLoser =
              player.totalScore === minScore &&
              activeGame.rounds > 0 &&
              activeGame.players.length > 1;

            return (
              <PlayerCard
                key={player.id}
                player={player}
                rank={rank}
                isWinner={isWinner}
                isLoser={isLoser}
                isParticipating={participatingPlayerIds.includes(player.id)}
                onToggleParticipation={() => toggleParticipation(player.id)}
                onDelete={handleDeletePlayer}
                onTransferAndDelete={handleTransferScore}
                otherPlayers={activeGame.players.filter((p) => p.id !== player.id)}
              />
            );
          })}
        </div>
      </main>

      {/* Floating Action Button */}
      <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-20 w-full max-w-xs px-4 pointer-events-none">
        <button
          onClick={() => {
            setEditingRound(null);
            setIsInputModalOpen(true);
          }}
          className="pointer-events-auto w-full bg-slate-800 text-white shadow-xl shadow-slate-800/30 rounded-[2rem] py-4 flex items-center justify-center gap-3 transition-all transform active:scale-95 font-black text-lg hover:-translate-y-1"
        >
          <div className="bg-white/20 p-1 rounded-full">
            <Plus className="w-5 h-5 stroke-[4]" />
          </div>
          Ghi Điểm
        </button>
      </div>

      {/* Modals */}
      <RoundInputModal
        isOpen={isInputModalOpen}
        onClose={() => {
          setIsInputModalOpen(false);
          setEditingRound(null);
        }}
        players={playersForModal}
        onSubmit={handleSaveRound}
        initialScores={editingRound?.initialScores}
        participatingPlayerIds={participatingPlayerIds}
        onToggleParticipation={toggleParticipation}
      />

      <HistoryDrawer
        isOpen={isHistoryDrawerOpen}
        onClose={() => setIsHistoryDrawerOpen(false)}
        players={activeGame.players}
        rounds={activeGame.rounds}
        onDeleteLastRound={deleteLastRound}
        onEditRound={(roundIndex, scores) =>
          activeGame.id && initiateEditRound(activeGame.id, roundIndex, scores)
        }
      />

      <AddPlayerModal
        isOpen={isAddPlayerModalOpen}
        onClose={() => setIsAddPlayerModalOpen(false)}
        onAdd={handleAddPlayer}
      />

      {renderNtfyModal()}
    </div>
  );
};

export default App;
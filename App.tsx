import React, { useState, useEffect, useRef } from 'react';
import { Plus, RotateCcw, History, Sparkles, LogOut, UserPlus, Briefcase, X, Key, Cloud, Shield, RefreshCw, Check } from 'lucide-react';
import { Player, GameState, RoundScores } from './types';
import { GameSetup } from './components/GameSetup';
import { PlayerCard } from './components/PlayerCard';
import { RoundInputModal } from './components/RoundInputModal';
import { HistoryDrawer } from './components/HistoryDrawer';
import { HomeScreen } from './components/HomeScreen';
import { HistoryScreen } from './components/HistoryScreen';
import { AddPlayerModal } from './components/AddPlayerModal';
import { PWAInstallPrompt } from './components/PWAInstallPrompt';
import { OfflineIndicator } from './components/OfflineIndicator';
import { AuthModal } from './components/AuthModal';
import { AccountManagementModal } from './components/AccountManagementModal';
import { MeetingKeyModal } from './components/MeetingKeyModal';
import { CloudSyncModal } from './components/CloudSyncModal';
import { testFirestoreConnection } from './firebase';
import { UserAccount, getStoredSession, ensureDefaultAdminExists } from './services/authService';
import {
  normalizeGameScores,
  publishMeetingKey,
  subscribeToMeetingKey,
  syncSessionToCloud,
} from './services/cloudSyncService';

// Helper to generate unique ID
const generateId = () => Math.random().toString(36).substr(2, 9);

const STORAGE_KEY = 'meeting-score-app-v2';
const HISTORY_KEY = 'meeting-history-v2';
const PARTICIPATION_KEY = 'meeting-participating-players';

type ViewState = 'HOME' | 'SETUP' | 'GAME' | 'HISTORY_VIEW';

// State for editing a round
interface EditingRoundState {
    gameId: string;
    roundIndex: number;
    initialScores: RoundScores;
}

const App: React.FC = () => {
  // --- Auth & Cloud State ---
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(() => getStoredSession());
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isAccountManagementOpen, setIsAccountManagementOpen] = useState(false);
  const [isMeetingKeyModalOpen, setIsMeetingKeyModalOpen] = useState(false);
  const [meetingKeyModalMode, setMeetingKeyModalMode] = useState<'ENTER' | 'SHARE'>('ENTER');
  const [isCloudSyncModalOpen, setIsCloudSyncModalOpen] = useState(false);

  // --- State ---
  const [view, setView] = useState<ViewState>('HOME');

  const [activeGame, setActiveGame] = useState<GameState | null>(() => {
    // Load active game from local storage
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        console.error("Failed to parse saved game", e);
      }
    }
    return null;
  });

  const [history, setHistory] = useState<GameState[]>(() => {
    // Load history
    const saved = localStorage.getItem(HISTORY_KEY);
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        console.error("Failed to parse history", e);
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
        console.error("Failed to parse participation", e);
      }
    }
    return [];
  });

  const [isInputModalOpen, setIsInputModalOpen] = useState(false);
  const [isHistoryDrawerOpen, setIsHistoryDrawerOpen] = useState(false); // In-game history drawer
  const [isAddPlayerModalOpen, setIsAddPlayerModalOpen] = useState(false);

  // Editing state
  const [editingRound, setEditingRound] = useState<EditingRoundState | null>(null);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');

  // Refs for real-time sync loop prevention
  const activeGameRef = useRef<GameState | null>(activeGame);
  activeGameRef.current = activeGame;
  const lastRemoteSyncIdRef = useRef<string | null>(null);
  const lastPushedSyncIdRef = useRef<string | null>(null);

  const getGameContentSignature = (g: GameState) =>
    JSON.stringify({
      id: g.id,
      gameName: g.gameName,
      rounds: g.rounds,
      meetingKey: g.meetingKey || '',
      roundDates: g.roundDates || [],
      players: g.players.map(p => ({
        id: p.id,
        name: p.name,
        totalScore: p.totalScore,
        history: p.history,
      })),
    });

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

  // Ensure participating IDs are valid when activeGame changes
  useEffect(() => {
    if (activeGame && participatingPlayerIds.length === 0) {
      setParticipatingPlayerIds(activeGame.players.map(p => p.id));
    } else if (activeGame) {
      // Filter out IDs that no longer exist in the active game
      const validIds = participatingPlayerIds.filter(id => activeGame.players.some(p => p.id === id));
      if (validIds.length !== participatingPlayerIds.length) {
        setParticipatingPlayerIds(validIds.length > 0 ? validIds : activeGame.players.map(p => p.id));
      }
    }
  }, [activeGame]);

  // Auto-push local activeGame mutations to Meeting Key and/or Cloud
  useEffect(() => {
    if (!activeGame) {
      setSyncStatus('idle');
      return;
    }

    const syncId = activeGame.lastSyncId;
    if (!syncId) return;
    if (syncId === lastRemoteSyncIdRef.current) return;
    if (syncId === lastPushedSyncIdRef.current) return;
    if (!activeGame.meetingKey && !currentUser) return;

    lastPushedSyncIdRef.current = syncId;
    setSyncStatus('syncing');

    const runSync = async () => {
      try {
        const tasks: Promise<unknown>[] = [];
        if (activeGame.meetingKey) {
          tasks.push(publishMeetingKey(activeGame.meetingKey, activeGame, currentUser?.username));
        }
        if (currentUser) {
          tasks.push(syncSessionToCloud(currentUser.username, activeGame));
        }
        await Promise.all(tasks);
        if (activeGameRef.current?.lastSyncId === syncId) {
          setSyncStatus('synced');
        }
      } catch (err) {
        console.error('Auto-sync failed:', err);
        if (activeGameRef.current?.lastSyncId === syncId) {
          setSyncStatus('error');
        }
      }
    };

    runSync();
  }, [activeGame, currentUser]);

  // Real-time listener when activeGame has a meetingKey
  useEffect(() => {
    const key = activeGame?.meetingKey;
    if (!key) return;

    const unsubscribe = subscribeToMeetingKey(
      key,
      (remoteGame) => {
        const local = activeGameRef.current;
        if (!local) return;

        // Skip echo of our own just-pushed mutation
        if (remoteGame.lastSyncId && remoteGame.lastSyncId === lastPushedSyncIdRef.current) {
          return;
        }

        const normalized = normalizeGameScores({
          ...remoteGame,
          isActive: true,
        });

        // Skip if content is identical to what we already show
        if (getGameContentSignature(normalized) === getGameContentSignature(local)) {
          return;
        }

        // Ignore strictly older snapshots
        const remoteTime = normalized.updatedAt ? new Date(normalized.updatedAt).getTime() : 0;
        const localTime = local.updatedAt ? new Date(local.updatedAt).getTime() : 0;
        if (localTime > 0 && remoteTime > 0 && remoteTime < localTime) {
          return;
        }

        const prevPlayerIds = new Set(local.players.map(p => p.id));
        const newlyAddedIds = normalized.players
          .filter(p => !prevPlayerIds.has(p.id))
          .map(p => p.id);

        if (newlyAddedIds.length > 0) {
          setParticipatingPlayerIds(prev => Array.from(new Set([...prev, ...newlyAddedIds])));
        }

        lastRemoteSyncIdRef.current = normalized.lastSyncId || normalized.updatedAt || null;
        setActiveGame(normalized);
        setSyncStatus('synced');
      },
      (err) => {
        console.error('Meeting key subscription error:', err);
        setSyncStatus('error');
      }
    );

    return () => unsubscribe();
  }, [activeGame?.meetingKey]);

  // Boot: Test Firestore & bootstrap default admin
  useEffect(() => {
    testFirestoreConnection();
    ensureDefaultAdminExists();
  }, []);

  // --- Handlers for Key and Cloud ---
  const handleLoadMeetingByKey = (loadedGame: GameState) => {
    const normalized = normalizeGameScores({
      ...loadedGame,
      isActive: true,
    });

    if (activeGame && activeGame.rounds > 0 && activeGame.id !== normalized.id) {
      if (!window.confirm("Đang có phiên họp dở trên máy. Bạn có muốn lưu lại phiên này và nạp phiên từ Key không?")) {
        return;
      }
      const savedCurrent = { ...activeGame, isActive: false, date: new Date().toISOString() };
      setHistory(prev => [savedCurrent, ...prev.filter(g => g.id !== savedCurrent.id && g.id !== normalized.id)]);
    } else {
      setHistory(prev => prev.filter(g => g.id !== normalized.id));
    }

    lastRemoteSyncIdRef.current = normalized.lastSyncId || normalized.updatedAt || null;
    setParticipatingPlayerIds(normalized.players.map(p => p.id));
    setActiveGame(normalized);
    setSyncStatus('synced');
    setView('GAME');
  };

  const handleUpdateActiveGameKey = (key: string) => {
    if (activeGame) {
      const now = new Date().toISOString();
      setActiveGame({
        ...activeGame,
        meetingKey: key,
        updatedAt: now,
        lastSyncId: generateId(),
      });
    }
  };

  const handleRestoreFromCloud = (game: GameState) => {
    const normalized = normalizeGameScores({
      ...game,
      isActive: true,
    });

    if (activeGame && activeGame.rounds > 0 && activeGame.id !== normalized.id) {
      if (!window.confirm("Đang có phiên họp dở trên máy. Bạn có muốn lưu lại phiên này và nạp phiên từ kho đám mây không?")) {
        return;
      }
      const savedCurrent = { ...activeGame, isActive: false, date: new Date().toISOString() };
      setHistory(prev => [savedCurrent, ...prev.filter(g => g.id !== savedCurrent.id && g.id !== normalized.id)]);
    } else {
      setHistory(prev => prev.filter(g => g.id !== normalized.id));
    }

    lastRemoteSyncIdRef.current = normalized.lastSyncId || normalized.updatedAt || null;
    setParticipatingPlayerIds(normalized.players.map(p => p.id));
    setActiveGame(normalized);
    setSyncStatus('synced');
    setView('GAME');
  };

  // --- Actions ---

  const handleStartGame = (names: string[]) => {
    const newPlayers: Player[] = names.map(name => ({
      id: generateId(),
      name: name,
      totalScore: 0,
      history: []
    }));
    
    // Random meeting names
    const funNames = ["Họp Giao Ban", "Daily Standup", "Chém Gió Hội", "Brainstorm Căng Não", "Tổng Kết Tuần", "Họp Chiến Lược", "Trà Chiều & Deadline"];
    const randomName = funNames[Math.floor(Math.random() * funNames.length)];
    const now = new Date().toISOString();

    const newGame: GameState = {
      id: generateId(),
      players: newPlayers,
      rounds: 0,
      gameName: randomName,
      isActive: true,
      date: now,
      updatedAt: now,
      lastSyncId: generateId(),
      roundDates: []
    };
    
    setParticipatingPlayerIds(newPlayers.map(p => p.id));
    setActiveGame(newGame);
    setView('GAME');
  };

  const handleFinishGame = () => {
    if (window.confirm('Tan họp rồi hả? Lưu biên bản nhé?')) {
      if (activeGame) {
        const now = new Date().toISOString();
        const finishedGame = normalizeGameScores({
          ...activeGame,
          isActive: false,
          date: now,
          updatedAt: now,
          lastSyncId: generateId(),
        });

        // Push final archived state to Cloud / Meeting Key if applicable
        if (finishedGame.meetingKey) {
          publishMeetingKey(finishedGame.meetingKey, finishedGame, currentUser?.username).catch(err =>
            console.error('Failed to publish finished game to meeting key:', err)
          );
        }
        if (currentUser) {
          syncSessionToCloud(currentUser.username, finishedGame).catch(err =>
            console.error('Failed to sync finished game to cloud:', err)
          );
        }

        setHistory(prev => [finishedGame, ...prev.filter(g => g.id !== finishedGame.id)]);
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
      if (!window.confirm("Đang có cuộc họp dở dang. Bạn có muốn lưu lại và chuyển sang cuộc họp cũ không?")) {
        return;
      }
      const savedCurrent = { ...activeGame, isActive: false, date: new Date().toISOString() };
      setHistory(prev => [savedCurrent, ...prev.filter(g => g.id !== savedCurrent.id && g.id !== normalized.id)]);
    } else {
      setHistory(prev => prev.filter(g => g.id !== normalized.id));
    }

    lastRemoteSyncIdRef.current = normalized.lastSyncId || normalized.updatedAt || null;
    setParticipatingPlayerIds(normalized.players.map(p => p.id));
    setActiveGame(normalized);
    setView('GAME');
  };

  const handleAddPlayer = (name: string) => {
    if (!activeGame) return;

    const newPlayerId = generateId();
    const now = new Date().toISOString();

    setParticipatingPlayerIds(prev => (prev.includes(newPlayerId) ? prev : [...prev, newPlayerId]));

    setActiveGame(prev => {
        if (!prev) return null;
        
        const newPlayer: Player = {
            id: newPlayerId,
            name: name,
            totalScore: 0,
            history: new Array(prev.rounds).fill(0) // Fill past rounds with 0
        };

        return {
            ...prev,
            players: [...prev.players, newPlayer],
            updatedAt: now,
            lastSyncId: generateId(),
        };
    });
  };

  const handleDeletePlayer = (playerId: string) => {
    if (!activeGame) return;
    const now = new Date().toISOString();
    setActiveGame(prev => {
      if (!prev) return null;
      return {
        ...prev,
        players: prev.players.filter(p => p.id !== playerId),
        updatedAt: now,
        lastSyncId: generateId(),
      };
    });
    setParticipatingPlayerIds(prev => prev.filter(id => id !== playerId));
  };

  const handleTransferScore = (fromPlayerId: string, toPlayerId: string) => {
    if (!activeGame) return;
    const fromPlayer = activeGame.players.find(p => p.id === fromPlayerId);
    if (!fromPlayer) return;
    const now = new Date().toISOString();

    setActiveGame(prev => {
      if (!prev) return null;
      const updatedPlayers = prev.players.map(p => {
        if (p.id === toPlayerId) {
          const newHistory = p.history.map((score, idx) => score + (fromPlayer.history[idx] || 0));
          return {
            ...p,
            history: newHistory,
            totalScore: newHistory.reduce((sum, val) => sum + (Number(val) || 0), 0)
          };
        }
        return p;
      }).filter(p => p.id !== fromPlayerId);

      return {
        ...prev,
        players: updatedPlayers,
        updatedAt: now,
        lastSyncId: generateId(),
      };
    });
    setParticipatingPlayerIds(prev => prev.filter(id => id !== fromPlayerId));
  };

  // Generic helper to update a specific game's rounds
  const updateGameRound = (game: GameState, roundIndex: number, newScores: RoundScores): GameState => {
      const now = new Date().toISOString();
      const updatedPlayers = game.players.map(player => {
          const newHistory = [...player.history];
          // Ensure history length covers roundIndex
          while (newHistory.length <= roundIndex) {
            newHistory.push(0);
          }
          // Update the specific round
          newHistory[roundIndex] = newScores[player.id] || 0;
          // Recalculate total score
          const newTotal = newHistory.reduce((sum, score) => sum + (Number(score) || 0), 0);
          
          return {
              ...player,
              history: newHistory,
              totalScore: newTotal
          };
      });
      return {
        ...game,
        players: updatedPlayers,
        updatedAt: now,
        lastSyncId: generateId(),
      };
  };

  const handleSaveRound = async (scores: RoundScores) => {
      // Scenario 1: Editing an existing round
      if (editingRound) {
          const { gameId, roundIndex } = editingRound;
          
          if (activeGame && activeGame.id === gameId) {
              // Update Active Game (auto-sync effect will push to key/cloud)
              setActiveGame(prev => prev ? updateGameRound(prev, roundIndex, scores) : null);
          } else {
              // Update History & sync updated history item if applicable
              setHistory(prev => prev.map(g => {
                  if (g.id === gameId) {
                      const updated = updateGameRound(g, roundIndex, scores);
                      if (updated.meetingKey) {
                        publishMeetingKey(updated.meetingKey, updated, currentUser?.username).catch(err =>
                          console.error('Failed to sync edited history round to key:', err)
                        );
                      }
                      if (currentUser) {
                        syncSessionToCloud(currentUser.username, updated).catch(err =>
                          console.error('Failed to sync edited history round to cloud:', err)
                        );
                      }
                      return updated;
                  }
                  return g;
              }));
          }
          setEditingRound(null);
          setIsInputModalOpen(false);
          return;
      }

      // Scenario 2: Adding a new round to active game
      if (!activeGame) return;

      const now = new Date().toISOString();

      setActiveGame(prev => {
        if (!prev) return null;
        const updatedPlayers = prev.players.map(player => {
          const score = scores[player.id] || 0;
          const newHistory = [...player.history, score];
          const newTotal = newHistory.reduce((sum, val) => sum + (Number(val) || 0), 0);
          return {
            ...player,
            history: newHistory,
            totalScore: newTotal
          };
        });

        return {
          ...prev,
          players: updatedPlayers,
          rounds: prev.rounds + 1,
          roundDates: [...(prev.roundDates || []), now],
          updatedAt: now,
          lastSyncId: generateId(),
        };
      });
      setIsInputModalOpen(false);
  };

  const initiateEditRound = (gameId: string, roundIndex: number, currentScores: RoundScores) => {
      setEditingRound({
          gameId,
          roundIndex,
          initialScores: currentScores
      });
      setIsInputModalOpen(true);
      // We don't necessarily close history drawer, so users can see the update instantly behind modal if visible
  };

  const deleteLastRound = () => {
      if (!activeGame || activeGame.rounds === 0) return;
      const now = new Date().toISOString();
      
      setActiveGame(prev => {
          if (!prev) return null;
          const updatedPlayers = prev.players.map(player => {
              const newHistory = [...player.history];
              newHistory.pop();
              const newTotal = newHistory.reduce((sum, val) => sum + (Number(val) || 0), 0);
              return {
                  ...player,
                  history: newHistory,
                  totalScore: newTotal
              };
          });
          
          const newRoundDates = prev.roundDates ? [...prev.roundDates] : [];
          newRoundDates.pop();

          return {
              ...prev,
              players: updatedPlayers,
              rounds: prev.rounds - 1,
              roundDates: newRoundDates,
              updatedAt: now,
              lastSyncId: generateId(),
          };
      });
      setIsHistoryDrawerOpen(false);
  };

  const clearAllHistory = () => {
    setHistory([]);
    setView('HOME');
  };

  const toggleParticipation = (playerId: string) => {
    setParticipatingPlayerIds(prev => {
      if (prev.includes(playerId)) {
        if (prev.length <= 1) return prev; // Keep at least one player
        return prev.filter(id => id !== playerId);
      }
      return [...prev, playerId];
    });
  };

  // Determine players to pass to modal (active game or from history if editing)
  let playersForModal: Player[] = [];
  if (editingRound) {
      if (activeGame && activeGame.id === editingRound.gameId) {
          playersForModal = activeGame.players;
      } else {
          const histGame = history.find(g => g.id === editingRound.gameId);
          if (histGame) playersForModal = histGame.players;
      }
  } else if (activeGame) {
      playersForModal = activeGame.players;
  }

  // --- Render Logic ---

  if (view === 'HOME') {
    return (
      <>
        <OfflineIndicator />
        <HomeScreen 
          activeGame={activeGame}
          currentUser={currentUser}
          onNewGame={() => setView('SETUP')}
          onContinue={() => setView('GAME')}
          onViewHistory={() => setView('HISTORY_VIEW')}
          onOpenAuth={() => setIsAuthModalOpen(true)}
          onOpenMeetingKey={() => {
            setMeetingKeyModalMode('ENTER');
            setIsMeetingKeyModalOpen(true);
          }}
          onOpenCloudSync={() => setIsCloudSyncModalOpen(true)}
        />

        {/* Global Modals on Home */}
        <AuthModal 
          isOpen={isAuthModalOpen}
          onClose={() => setIsAuthModalOpen(false)}
          currentUser={currentUser}
          onLoginSuccess={(user) => setCurrentUser(user)}
          onLogout={() => setCurrentUser(null)}
          onOpenAccountManagement={() => setIsAccountManagementOpen(true)}
          onOpenCloudSync={() => setIsCloudSyncModalOpen(true)}
        />

        <AccountManagementModal 
          isOpen={isAccountManagementOpen}
          onClose={() => setIsAccountManagementOpen(false)}
          currentUser={currentUser}
        />

        <MeetingKeyModal 
          isOpen={isMeetingKeyModalOpen}
          onClose={() => setIsMeetingKeyModalOpen(false)}
          activeGame={activeGame}
          currentUser={currentUser}
          onLoadGame={handleLoadMeetingByKey}
          onUpdateActiveGameKey={handleUpdateActiveGameKey}
          defaultMode={meetingKeyModalMode}
        />

        <CloudSyncModal 
          isOpen={isCloudSyncModalOpen}
          onClose={() => setIsCloudSyncModalOpen(false)}
          currentUser={currentUser}
          localHistory={history}
          activeGame={activeGame}
          onRestoreToLocal={handleRestoreFromCloud}
          onOpenAuth={() => setIsAuthModalOpen(true)}
        />
      </>
    );
  }

  if (view === 'HISTORY_VIEW') {
    return (
      <>
        <OfflineIndicator />
        <HistoryScreen 
            history={history}
            onBack={() => setView('HOME')}
            onClearHistory={clearAllHistory}
            onRestore={handleRestoreGame}
            onEditRound={initiateEditRound}
        />
        {/* Modal for editing history rounds */}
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
        <GameSetup 
          onStartGame={handleStartGame} 
          onBack={() => setView('HOME')}
        />
      </>
    );
  }

  // GAME VIEW
  if (!activeGame) {
      setView('HOME');
      return null;
  }

  // Sort players for display
  const sortedByScore = [...activeGame.players].sort((a, b) => b.totalScore - a.totalScore);
  const maxScore = sortedByScore[0]?.totalScore;
  const minScore = sortedByScore[sortedByScore.length - 1]?.totalScore;

  return (
    <div className="min-h-screen bg-sky-50 text-slate-800 pb-32">
      <OfflineIndicator />
      {/* Header */}
      <header className="sticky top-0 z-30 bg-white/80 backdrop-blur-xl border-b border-slate-100 px-4 py-3 flex items-center justify-between shadow-sm">
        <div className="flex flex-col min-w-0 pr-2">
            <h1 className="font-black text-base sm:text-lg text-slate-800 leading-tight flex items-center gap-1.5 truncate">
                <Briefcase className="w-4 h-4 sm:w-5 sm:h-5 text-sky-500 shrink-0" />
                <span className="truncate">{activeGame.gameName}</span>
            </h1>
            <div className="flex items-center gap-1.5 sm:gap-2 text-xs font-bold text-slate-400 uppercase tracking-wider ml-5 sm:ml-6 mt-0.5 flex-wrap">
              <span>Phiên {activeGame.rounds}</span>
              {activeGame.meetingKey && (
                <span className="text-[10px] bg-amber-100 text-amber-800 font-mono px-1.5 py-0.2 rounded-md font-black inline-flex items-center gap-1">
                  Key: {activeGame.meetingKey}
                  {syncStatus === 'syncing' && <RefreshCw className="w-2.5 h-2.5 animate-spin text-amber-700" />}
                  {syncStatus === 'synced' && <Check className="w-2.5 h-2.5 text-emerald-600 stroke-[3]" />}
                </span>
              )}
              {!activeGame.meetingKey && currentUser && syncStatus !== 'idle' && (
                <span className="text-[10px] bg-sky-100 text-sky-700 px-1.5 py-0.2 rounded-md font-black inline-flex items-center gap-1">
                  {syncStatus === 'syncing' ? (
                    <RefreshCw className="w-2.5 h-2.5 animate-spin" />
                  ) : syncStatus === 'synced' ? (
                    <Check className="w-2.5 h-2.5 text-emerald-600 stroke-[3]" />
                  ) : null}
                  Cloud
                </span>
              )}
            </div>
        </div>
        
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
           {/* Meeting Key sharing */}
           <button 
             onClick={() => {
               setMeetingKeyModalMode('SHARE');
               setIsMeetingKeyModalOpen(true);
             }}
             className="p-2 sm:p-2.5 rounded-2xl bg-white text-amber-500 border border-slate-200 hover:bg-amber-50 transition-colors shadow-2xs"
             title="Mã Key phiên họp (tiếp tục trên máy khác)"
           >
             <Key className="w-4 h-4 sm:w-5 sm:h-5" />
           </button>

           {/* Cloud Sync & Storage */}
           <button 
             onClick={() => setIsCloudSyncModalOpen(true)}
             className="p-2 sm:p-2.5 rounded-2xl bg-white text-sky-500 border border-slate-200 hover:bg-sky-50 transition-colors shadow-2xs"
             title={currentUser ? `Kho đám mây: @${currentUser.username}` : "Lưu vào kho đám mây"}
           >
             <Cloud className="w-4 h-4 sm:w-5 sm:h-5" />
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
            // Calculate rank
            const rank = sortedByScore.findIndex(p => p.id === player.id) + 1;
            const isWinner = player.totalScore === maxScore && activeGame.rounds > 0;
            const isLoser = player.totalScore === minScore && activeGame.rounds > 0 && activeGame.players.length > 1;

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
                otherPlayers={activeGame.players.filter(p => p.id !== player.id)}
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
        onEditRound={(roundIndex, scores) => activeGame.id && initiateEditRound(activeGame.id, roundIndex, scores)}
      />

      <AddPlayerModal 
          isOpen={isAddPlayerModalOpen}
          onClose={() => setIsAddPlayerModalOpen(false)}
          onAdd={handleAddPlayer}
      />

      {/* Global Cloud, Auth & Meeting Key Modals */}
      <AuthModal 
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        currentUser={currentUser}
        onLoginSuccess={(user) => setCurrentUser(user)}
        onLogout={() => setCurrentUser(null)}
        onOpenAccountManagement={() => setIsAccountManagementOpen(true)}
        onOpenCloudSync={() => setIsCloudSyncModalOpen(true)}
      />

      <AccountManagementModal 
        isOpen={isAccountManagementOpen}
        onClose={() => setIsAccountManagementOpen(false)}
        currentUser={currentUser}
      />

      <MeetingKeyModal 
        isOpen={isMeetingKeyModalOpen}
        onClose={() => setIsMeetingKeyModalOpen(false)}
        activeGame={activeGame}
        currentUser={currentUser}
        onLoadGame={handleLoadMeetingByKey}
        onUpdateActiveGameKey={handleUpdateActiveGameKey}
        defaultMode={meetingKeyModalMode}
      />

      <CloudSyncModal 
        isOpen={isCloudSyncModalOpen}
        onClose={() => setIsCloudSyncModalOpen(false)}
        currentUser={currentUser}
        localHistory={history}
        activeGame={activeGame}
        onRestoreToLocal={handleRestoreFromCloud}
        onOpenAuth={() => setIsAuthModalOpen(true)}
      />
    </div>
  );
};

export default App;
import React, { useState, useEffect } from 'react';
import {
  X,
  Bell,
  Copy,
  Check,
  RefreshCw,
  ExternalLink,
  Send,
  Smartphone,
  AlertCircle,
  CheckCircle2,
  ClipboardList,
} from 'lucide-react';
import { GameState } from '../types';
import {
  NtfyConfig,
  generateNtfyTopic,
  sanitizeNtfyTopic,
  isValidNtfyTopic,
  getNtfyAppUrl,
  getNtfyWebUrl,
  sendNtfyMessage,
  formatCurrentStandingsNotification,
} from '../services/ntfyService';

interface NtfyModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: NtfyConfig;
  onUpdateConfig: (next: NtfyConfig) => void;
  activeGame: GameState | null;
}

export const NtfyModal: React.FC<NtfyModalProps> = ({
  isOpen,
  onClose,
  config,
  onUpdateConfig,
  activeGame,
}) => {
  const [topicInput, setTopicInput] = useState(config.topic);
  const [copied, setCopied] = useState(false);
  const [sending, setSending] = useState<'test' | 'standings' | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setTopicInput(config.topic);
      setCopied(false);
      setFeedback(null);
    }
  }, [isOpen, config.topic]);

  if (!isOpen) return null;

  const validTopic = isValidNtfyTopic(config.topic);
  const appUrl = getNtfyAppUrl(config.topic);
  const webUrl = getNtfyWebUrl(config.topic);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(config.topic);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setFeedback({ type: 'error', text: 'Không thể sao chép tự động, vui lòng bôi đen mã để copy.' });
    }
  };

  const handleGenerateNewTopic = () => {
    const nextTopic = generateNtfyTopic();
    setTopicInput(nextTopic);
    onUpdateConfig({ ...config, topic: nextTopic, autoSend: true });
    setCopied(false);
    setFeedback({
      type: 'success',
      text: 'Đã tạo ID ntfy mới! Bấm "Mở & Follow trong app ntfy" để theo dõi.',
    });
  };

  const handleSaveCustomTopic = () => {
    const cleaned = sanitizeNtfyTopic(topicInput);
    if (!isValidNtfyTopic(cleaned)) {
      setFeedback({
        type: 'error',
        text: 'ID ntfy phải có từ 4–64 ký tự (chữ không dấu, số, dấu - hoặc _).',
      });
      return;
    }
    setTopicInput(cleaned);
    onUpdateConfig({ ...config, topic: cleaned });
    setFeedback({ type: 'success', text: `Đã cập nhật ID ntfy: ${cleaned}` });
  };

  const handleToggleAutoSend = () => {
    onUpdateConfig({ ...config, autoSend: !config.autoSend });
  };

  const handleSendTest = async () => {
    setSending('test');
    setFeedback(null);
    try {
      await sendNtfyMessage({
        topic: config.topic,
        title: 'Sổ Tay Họp Vui Vẻ',
        message: `Kết nối ntfy thành công!\nTừ giờ sau mỗi phiên cộng điểm, kết quả của tất cả thành viên sẽ được báo về đây.`,
        tags: ['bell', 'white_check_mark'],
        priority: 3,
      });
      setFeedback({
        type: 'success',
        text: 'Đã gửi tin thử! Kiểm tra thông báo trong app ntfy trên điện thoại nhé.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gửi tin thử thất bại.',
      });
    } finally {
      setSending(null);
    }
  };

  const handleSendStandings = async () => {
    if (!activeGame) return;
    setSending('standings');
    setFeedback(null);
    try {
      const payload = formatCurrentStandingsNotification(activeGame);
      await sendNtfyMessage({
        topic: config.topic,
        ...payload,
      });
      setFeedback({
        type: 'success',
        text: 'Đã gửi bảng điểm hiện tại về ntfy!',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gửi bảng điểm thất bại.',
      });
    } finally {
      setSending(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-sm">
      <div className="absolute inset-0" onClick={onClose} />

      <div className="relative w-full max-w-md bg-white rounded-3xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-emerald-50 border-b border-emerald-100 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500 text-white flex items-center justify-center shadow-xs">
              <Bell className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black text-slate-800 leading-tight">
                Báo Tin Qua ntfy
              </h2>
              <p className="text-xs font-bold text-emerald-700">
                Tự động báo kết quả sau mỗi phiên
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-800 rounded-full hover:bg-slate-200 transition-colors"
            aria-label="Đóng"
          >
            <X className="w-5 h-5 stroke-[2.5]" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {feedback && (
            <div
              className={`p-3 rounded-2xl text-xs font-bold border flex items-start gap-2 ${
                feedback.type === 'success'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-red-50 text-red-600 border-red-200'
              }`}
            >
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {/* Topic ID Box */}
          <div className="space-y-2">
            <label className="block text-xs font-black text-slate-500 uppercase tracking-wider">
              ID kênh ntfy của bạn
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={topicInput}
                onChange={(e) => setTopicInput(e.target.value)}
                onBlur={() => {
                  if (topicInput !== config.topic && isValidNtfyTopic(sanitizeNtfyTopic(topicInput))) {
                    handleSaveCustomTopic();
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveCustomTopic();
                }}
                placeholder="vd: sotayhop-abc123"
                className="flex-1 min-w-0 bg-slate-900 text-emerald-400 font-mono font-black text-sm sm:text-base tracking-wide px-3.5 py-3 rounded-2xl border border-slate-700 outline-none focus:ring-2 focus:ring-emerald-400"
              />
              <button
                type="button"
                onClick={handleCopy}
                className="p-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-2xl transition-colors shrink-0"
                title="Sao chép ID"
              >
                {copied ? (
                  <Check className="w-5 h-5 text-emerald-600" />
                ) : (
                  <Copy className="w-5 h-5" />
                )}
              </button>
              <button
                type="button"
                onClick={handleGenerateNewTopic}
                className="p-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-2xl transition-colors shrink-0"
                title="Tạo ID ntfy mới"
              >
                <RefreshCw className="w-5 h-5" />
              </button>
            </div>
            {topicInput !== config.topic && (
              <button
                type="button"
                onClick={handleSaveCustomTopic}
                className="text-xs font-bold text-emerald-700 hover:underline"
              >
                Lưu ID vừa nhập
              </button>
            )}
            {copied && (
              <p className="text-xs font-bold text-emerald-600">Đã sao chép ID vào bộ nhớ tạm!</p>
            )}
          </div>

          {/* Primary Deep Link Button to Follow in ntfy App */}
          {validTopic && (
            <div className="space-y-2">
              <a
                href={appUrl}
                className="w-full py-3.5 px-4 bg-emerald-500 hover:bg-emerald-600 active:scale-[0.98] text-white font-black text-sm rounded-2xl shadow-md shadow-emerald-500/20 flex items-center justify-center gap-2 transition-all"
              >
                <Smartphone className="w-4 h-4" />
                <span>Mở & Follow trong app ntfy</span>
              </a>

              <a
                href={webUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Xem kênh trên web (ntfy.sh)</span>
              </a>
            </div>
          )}

          {/* Auto-send toggle */}
          <button
            type="button"
            onClick={handleToggleAutoSend}
            className="w-full p-3.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-2xl flex items-center justify-between gap-3 text-left transition-colors"
          >
            <div>
              <div className="text-sm font-black text-slate-800">
                Tự động báo sau mỗi phiên
              </div>
              <div className="text-xs font-semibold text-slate-500">
                Gửi kết quả của tất cả ngay khi lưu điểm hoặc tan họp
              </div>
            </div>
            <div
              className={`w-12 h-7 rounded-full p-1 transition-colors shrink-0 ${
                config.autoSend ? 'bg-emerald-500' : 'bg-slate-300'
              }`}
            >
              <div
                className={`w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                  config.autoSend ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </div>
          </button>

          {/* Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleSendTest}
              disabled={sending !== null || !validTopic}
              className="py-3 px-3 bg-sky-50 hover:bg-sky-100 disabled:opacity-50 text-sky-700 border border-sky-200 font-black text-xs rounded-2xl flex items-center justify-center gap-1.5 transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{sending === 'test' ? 'Đang gửi...' : 'Gửi tin thử'}</span>
            </button>

            {activeGame && (
              <button
                type="button"
                onClick={handleSendStandings}
                disabled={sending !== null || !validTopic}
                className="py-3 px-3 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-800 border border-amber-200 font-black text-xs rounded-2xl flex items-center justify-center gap-1.5 transition-colors"
              >
                <ClipboardList className="w-3.5 h-3.5" />
                <span>{sending === 'standings' ? 'Đang gửi...' : 'Gửi bảng điểm'}</span>
              </button>
            )}
          </div>

          {/* Short instructions */}
          <div className="p-3 bg-slate-50 rounded-2xl text-xs text-slate-600 font-semibold space-y-1 border border-slate-100">
            <p className="font-black text-slate-700">Cách nhận thông báo trên điện thoại:</p>
            <p>1. Cài app miễn phí <strong>ntfy</strong> trên App Store hoặc Google Play.</p>
            <p>2. Bấm <strong>"Mở & Follow trong app ntfy"</strong> ở trên (hoặc copy ID dán vào app).</p>
            <p>3. Có thể chia sẻ ID này cho mọi người trong cuộc họp để cùng nhận điểm.</p>
          </div>
        </div>
      </div>
    </div>
  );
};

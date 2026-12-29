import React, { useEffect, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { User, QuizHistoryItem, FeedbackRecord, ChatRecord } from '../types';
import { getMyHistory } from '../services/dataService';
import { getFeedbackByUid } from '../services/feedbackService';
import { getChatByUid } from '../services/chatHistoryService';
import { useLanguage } from '../LanguageContext';

export type MyHistoryItem = QuizHistoryItem & { id: string };

interface StudentDashboardProps {
  user: User;
  onClose: () => void;
  onContinue: (item: MyHistoryItem) => void; // unfinished: continue the same exercise record
  onRedo: (item: MyHistoryItem) => void; // completed: start it again as a new record
}

type Filter = 'all' | 'inProgress' | 'completed';

// The learner's own back office: every exercise they drew, the AI feedback after each
// submission, and their chatbot conversations, all linked by the exercise's historyId.
export const StudentDashboard: React.FC<StudentDashboardProps> = ({ user, onClose, onContinue, onRedo }) => {
  const { lang, t } = useLanguage();
  const s = t.student;
  const locale = lang === 'th' ? 'th-TH' : 'en-US';

  const [history, setHistory] = useState<MyHistoryItem[]>([]);
  const [feedback, setFeedback] = useState<FeedbackRecord[]>([]);
  const [chats, setChats] = useState<ChatRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [openCodeKey, setOpenCodeKey] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [h, f, c] = await Promise.all([
          getMyHistory(user.uid),
          getFeedbackByUid(user.uid),
          getChatByUid(user.uid)
        ]);
        if (cancelled) return;
        setHistory(h);
        setFeedback(f);
        setChats(c);
      } catch (error) {
        console.error("Failed to load student dashboard:", error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [user.uid]);

  const feedbackByHistory = useMemo(() => groupByHistory(feedback), [feedback]);
  const chatsByHistory = useMemo(() => groupByHistory(chats), [chats]);

  const completedCount = history.filter(h => h.isCorrect).length;
  const visible = history.filter(h =>
    filter === 'all' ? true : filter === 'completed' ? h.isCorrect : !h.isCorrect
  );

  const formatDuration = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const sec = seconds % 60;
    const parts = [];
    if (h > 0) parts.push(`${h} ${t.profile.h}`);
    if (m > 0 || h > 0) parts.push(`${m} ${t.profile.m}`);
    parts.push(`${sec} ${t.profile.s}`);
    return parts.join(' ');
  };
  const formatDateTime = (ts?: number) => ts ? new Date(ts).toLocaleString(locale) : '-';

  const statusOf = (h: MyHistoryItem) =>
    h.isCorrect
      ? { label: s.status.done, cls: 'bg-green-100 text-green-700' }
      : (h.attempts || 0) > 0
        ? { label: s.status.inProgress, cls: 'bg-amber-100 text-amber-700' }
        : { label: s.status.notStarted, cls: 'bg-slate-100 text-slate-600' };

  // Older records have no requirements stored and cannot be reopened
  const canOpen = (h: MyHistoryItem) => !!h.initialCode && !!h.requirements;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 animate-fade-in font-sans">
      <div className="bg-white rounded-2xl shadow-2xl max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-gradient-to-br from-blue-600 to-indigo-700 p-6 flex justify-between items-start text-white shrink-0">
          <div>
            <h2 className="text-2xl font-bold font-display">{s.title}</h2>
            <p className="text-blue-100 text-sm">{s.subtitle}</p>
          </div>
          <button
            onClick={onClose}
            aria-label={s.close}
            className="p-2 bg-white/10 hover:bg-white/20 rounded-full transition-colors"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 scrollbar-thin">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-16 text-slate-500">
              <div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mb-3"></div>
              {s.loading}
            </div>
          ) : (
            <>
              {/* Summary */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
                <StatTile label={s.total} value={history.length} cls="text-blue-600" />
                <StatTile label={s.completed} value={completedCount} cls="text-green-600" />
                <StatTile label={s.inProgress} value={history.length - completedCount} cls="text-amber-600" />
                <StatTile label={s.chats} value={chats.length} cls="text-indigo-600" />
              </div>

              {/* Filter */}
              <div className="flex gap-2 mb-4">
                {([
                  ['all', s.filterAll],
                  ['inProgress', s.filterInProgress],
                  ['completed', s.filterCompleted]
                ] as [Filter, string][]).map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => setFilter(key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                      filter === key
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {visible.length === 0 ? (
                <p className="text-center text-slate-400 py-10 text-sm">{s.empty}</p>
              ) : (
                <div className="space-y-3">
                  {visible.map(h => {
                    const status = statusOf(h);
                    const itemFeedback = [...(feedbackByHistory[h.id] || [])]
                      .sort((a, b) => a.attemptNumber - b.attemptNumber || a.timestamp - b.timestamp);
                    const itemChats = [...(chatsByHistory[h.id] || [])]
                      .sort((a, b) => a.questionTimestamp - b.questionTimestamp);
                    const expanded = expandedId === h.id;

                    return (
                      <div key={h.id} className="border border-slate-200 rounded-xl overflow-hidden bg-white shadow-sm">
                        <div className="p-4 flex flex-col md:flex-row md:items-center gap-3">
                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 mb-1">
                              {h.questionCode && (
                                <span className="text-[10px] font-mono font-bold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">{h.questionCode}</span>
                              )}
                              <span className="text-[10px] font-bold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded uppercase">{h.topic}</span>
                              <span className="text-xs font-bold text-slate-500">{h.difficulty}</span>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${status.cls}`}>{status.label}</span>
                              {!h.isCorrect && h.draftCode && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-indigo-50 text-indigo-600">{s.draftSaved}</span>
                              )}
                            </div>
                            <div className="text-sm font-bold text-slate-800 truncate">{h.title}</div>
                            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500 mt-1">
                              <span>{s.attempts} <b className="text-slate-700">{Math.max(h.attempts || 0, itemFeedback.length)}</b> {s.times}</span>
                              <span>{s.chatCount} <b className="text-slate-700">{itemChats.length}</b> {s.times}</span>
                              <span>{s.timeSpent} <b className="text-slate-700">{formatDuration(h.timeSpent || 0)}</b></span>
                              <span>{s.lastActive} {formatDateTime(h.lastActiveAt ?? h.timestamp)}</span>
                            </div>
                          </div>
                          <div className="flex gap-2 shrink-0">
                            <button
                              onClick={() => setExpandedId(expanded ? null : h.id)}
                              className="px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors"
                            >
                              {expanded ? s.hideDetails : s.showDetails}
                            </button>
                            {canOpen(h) && (
                              h.isCorrect ? (
                                <button
                                  onClick={() => onRedo(h)}
                                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-800 text-white hover:bg-slate-700 transition-colors"
                                >
                                  {s.redo}
                                </button>
                              ) : (
                                <button
                                  onClick={() => onContinue(h)}
                                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-700 transition-colors"
                                >
                                  {s.continue}
                                </button>
                              )
                            )}
                          </div>
                        </div>

                        {expanded && (
                          <div className="border-t border-slate-100 bg-slate-50 p-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
                            {/* AI feedback after each submission */}
                            <section>
                              <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wide mb-2">{s.feedbackLog}</h4>
                              {itemFeedback.length === 0 ? (
                                <p className="text-xs text-slate-400">{s.noFeedback}</p>
                              ) : (
                                <div className="space-y-2">
                                  {itemFeedback.map(f => {
                                    const codeKey = `${h.id}-${f.attemptNumber}-${f.timestamp}`;
                                    return (
                                      <div key={codeKey} className="bg-white border border-slate-200 rounded-lg p-3">
                                        <div className="flex items-center justify-between mb-2 text-[11px]">
                                          <span className="font-bold text-slate-700">{s.attemptNo} {f.attemptNumber}</span>
                                          <span className="text-slate-400">{formatDateTime(f.timestamp)}</span>
                                        </div>
                                        <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded mb-2 ${f.isCorrect ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                                          {f.isCorrect ? s.correct : s.incorrect}
                                        </span>
                                        <div className="prose prose-slate prose-sm max-w-none text-xs">
                                          <ReactMarkdown>{f.feedback}</ReactMarkdown>
                                        </div>
                                        {!f.isCorrect && f.errorLines?.length > 0 && (
                                          <div className="mt-2 text-[11px] font-mono text-red-600">{s.errorLines} {f.errorLines.join(', ')}</div>
                                        )}
                                        {f.userCode && (
                                          <>
                                            <button
                                              onClick={() => setOpenCodeKey(openCodeKey === codeKey ? null : codeKey)}
                                              className="mt-2 text-[11px] font-bold text-blue-600 hover:underline"
                                            >
                                              {s.submittedCode} {openCodeKey === codeKey ? '▲' : '▼'}
                                            </button>
                                            {openCodeKey === codeKey && (
                                              <pre className="mt-1 p-2 text-[10px] font-mono bg-slate-900 text-green-400 rounded overflow-x-auto max-h-48 whitespace-pre-wrap break-words">{f.userCode}</pre>
                                            )}
                                          </>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </section>

                            {/* Chatbot conversation */}
                            <section>
                              <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wide mb-2">{s.chatLog}</h4>
                              {itemChats.length === 0 ? (
                                <p className="text-xs text-slate-400">{s.noChat}</p>
                              ) : (
                                <div className="space-y-3">
                                  {itemChats.map(c => (
                                    <div key={`${c.messageNumber}-${c.questionTimestamp}`} className="space-y-1.5">
                                      <div className="flex justify-end">
                                        <div className="max-w-[90%] bg-blue-600 text-white rounded-2xl rounded-br-none px-3 py-2 text-xs">
                                          <div className="text-[10px] text-blue-100 mb-0.5">{s.you} · {formatDateTime(c.questionTimestamp)}</div>
                                          <div className="whitespace-pre-wrap break-words">{c.question}</div>
                                        </div>
                                      </div>
                                      <div className="flex justify-start">
                                        <div className="max-w-[90%] bg-white border border-slate-200 text-slate-700 rounded-2xl rounded-bl-none px-3 py-2 text-xs">
                                          <div className="text-[10px] text-slate-400 mb-0.5">{s.ai} · {formatDateTime(c.answerTimestamp)}</div>
                                          <div className="prose prose-slate prose-sm max-w-none text-xs">
                                            <ReactMarkdown>{c.answer}</ReactMarkdown>
                                          </div>
                                        </div>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </section>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

const StatTile: React.FC<{ label: string; value: number; cls: string }> = ({ label, value, cls }) => (
  <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 text-center">
    <div className={`text-2xl font-bold font-display ${cls}`}>{value}</div>
    <div className="text-[11px] text-slate-500 uppercase tracking-wide">{label}</div>
  </div>
);

function groupByHistory<T extends { historyId: string }>(rows: T[]): Record<string, T[]> {
  return rows.reduce((acc, r) => {
    (acc[r.historyId] = acc[r.historyId] || []).push(r);
    return acc;
  }, {} as Record<string, T[]>);
}


import React, { useState } from 'react';
import { User } from '../types';
import { useLanguage } from '../LanguageContext';

interface ProfileViewProps {
  user: User;
  onClose: () => void;
  onLogout: () => void;
  onRedoChallenge: (item: any) => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({ user, onClose, onLogout, onRedoChallenge }) => {
  const { lang, t } = useLanguage();
  const solvedFromHistory = user.stats.history.filter(h => h.isCorrect).length;
  const displaySolved = Math.max(user.stats.totalSolved, solvedFromHistory);
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4 animate-fade-in">
      <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full overflow-hidden">
        <div className="relative bg-gradient-to-br from-blue-600 to-indigo-700 p-8 text-white">
          <button
            onClick={onClose}
            className="absolute top-4 right-4 p-2 bg-white/10 hover:bg-white/20 rounded-full transition-colors"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
          </button>

          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-full bg-white text-blue-600 flex items-center justify-center text-2xl font-bold border-4 border-blue-400/50">
              {user.name.charAt(0).toUpperCase()}
            </div>
            <div>
              <h2 className="text-2xl font-bold font-display">{user.name}</h2>
              <p className="text-blue-200 text-sm">@{user.username} • {user.role}</p>
            </div>
          </div>
        </div>

        <div className="p-8">
          <div className="grid grid-cols-2 gap-4 mb-8">
            <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 text-center">
              <div className="text-3xl font-bold text-blue-600 font-display">{displaySolved}</div>
              <div className="text-xs text-slate-500 uppercase tracking-wide">{t.profile.solved}</div>
            </div>
            <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 text-center">
              <div className="text-3xl font-bold text-green-600 font-display">{user.stats.totalViewed}</div>
              <div className="text-xs text-slate-500 uppercase tracking-wide">{t.profile.viewed}</div>
            </div>
          </div>

          <h3 className="font-bold text-slate-800 mb-4 flex items-center gap-2">
            <svg className="w-5 h-5 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
            {t.profile.historyTitle}
          </h3>
          <div className="max-h-64 overflow-y-auto pr-2 space-y-2 scrollbar-thin">
            {user.stats.history.length === 0 ? (
              <p className="text-center text-slate-400 py-4 text-sm">{t.profile.noHistory}</p>
            ) : (
              [...user.stats.history].map((item, idx) => (
                <div key={idx} className="bg-white border border-slate-100 rounded-lg shadow-sm overflow-hidden">
                  <div className="p-3">
                    <div className="flex items-center justify-between mb-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-bold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded uppercase">{item.topic}</span>
                        <span className="text-xs font-bold text-slate-500">{item.difficulty}</span>
                      </div>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                        item.isCorrect ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                      }`}>
                        {item.isCorrect ? t.profile.success : t.profile.failed}
                      </span>
                    </div>
                    <div
                      className="text-sm font-bold text-slate-800 mb-2 truncate hover:text-blue-600 hover:underline cursor-pointer flex items-center gap-2 group"
                      onClick={() => onRedoChallenge(item)}
                    >
                      {item.title}
                      <svg className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                    </div>
                    <div className="flex justify-between items-center text-[10px] text-slate-400">
                      <div className="flex gap-3">
                        <span>{t.profile.attempts} <span className="font-bold text-slate-600">{item.attempts}</span></span>
                        <span>{t.profile.time} <span className="font-bold text-slate-600">
                          {(() => {
                            const h = Math.floor(item.timeSpent / 3600);
                            const m = Math.floor((item.timeSpent % 3600) / 60);
                            const s = item.timeSpent % 60;
                            const parts = [];
                            if (h > 0) parts.push(`${h} ${t.profile.h}`);
                            if (m > 0 || h > 0) parts.push(`${m} ${t.profile.m}`);
                            parts.push(`${s} ${t.profile.s}`);
                            return parts.join(' ');
                          })()}
                        </span></span>
                      </div>
                      <span>{new Date(item.timestamp).toLocaleDateString(lang === 'th' ? 'th-TH' : 'en-US')}</span>
                    </div>
                  </div>
                  {item.userCode && (
                    <>
                      <button
                        onClick={() => setExpandedIdx(expandedIdx === idx ? null : idx)}
                        className="w-full flex items-center justify-between px-3 py-1.5 bg-slate-50 border-t border-slate-100 text-[10px] font-bold text-slate-500 hover:bg-slate-100 transition-colors"
                      >
                        <span className="flex items-center gap-1">
                          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4" /></svg>
                          {t.profile.myAnswer}
                        </span>
                        <svg className={`w-3 h-3 transition-transform ${expandedIdx === idx ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                      </button>
                      {expandedIdx === idx && (
                        <div className="border-t border-slate-100">
                          <pre className="p-3 text-[10px] font-mono text-slate-700 bg-slate-900 text-green-400 overflow-x-auto max-h-48 whitespace-pre-wrap break-words leading-relaxed">{item.userCode}</pre>
                        </div>
                      )}
                    </>
                  )}
                </div>
              ))
            )}
          </div>

          <div className="mt-8 pt-6 border-t border-slate-100 flex justify-between items-center">
            <button
               onClick={onLogout}
               className="text-red-500 hover:text-red-700 text-sm font-bold flex items-center gap-2 px-4 py-2 rounded-lg hover:bg-red-50 transition-colors"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" /></svg>
              {t.profile.logout}
            </button>
            <button
               onClick={onClose}
               className="px-6 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-bold text-sm transition-colors"
            >
              {t.profile.close}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

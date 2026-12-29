
import React, { useState } from 'react';
import { loginUser, registerUser, loginAsGuest, resetPassword } from '../services/dataService';
import { User } from '../types';
import { useLanguage } from '../LanguageContext';

interface AuthViewProps {
  onLoginSuccess: (user: User) => void;
}

export const AuthView: React.FC<AuthViewProps> = ({ onLoginSuccess }) => {
  const { lang, toggleLang, t } = useLanguage();
  const [mode, setMode] = useState<'LOGIN' | 'REGISTER' | 'FORGOT'>('LOGIN');
  const [formData, setFormData] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setLoading(true);

    try {
      if (mode === 'LOGIN') {
        const user = await loginUser(formData.email, formData.password);
        if (user) {
          onLoginSuccess(user);
        } else {
          setError(t.auth.errUserNotFound);
        }
      } else if (mode === 'REGISTER') {
        if (!formData.name || !formData.email || !formData.password) {
          setError(t.auth.errFillAll);
          setLoading(false);
          return;
        }
        if (formData.password.length < 6) {
          setError(t.auth.errPassShort);
          setLoading(false);
          return;
        }
        const newUser = await registerUser(formData.name, formData.email, formData.password);
        onLoginSuccess(newUser);
      } else if (mode === 'FORGOT') {
        if (!formData.email) {
          setError(t.auth.errEmailReq);
          setLoading(false);
          return;
        }
        await resetPassword(formData.email);
        setSuccess(t.auth.resetSent);
      }
    } catch (err: any) {
      console.error(err);
      if (err.code === 'auth/user-not-found' || err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential') {
        setError(t.auth.errInvalidCred);
      } else if (err.code === 'auth/email-already-in-use') {
        setError(t.auth.errEmailInUse);
      } else if (err.code === 'auth/weak-password') {
        setError(t.auth.errPassShort);
      } else if (err.code === 'auth/invalid-email') {
        setError(t.auth.errInvalidEmail);
      } else if (err.code === 'auth/operation-not-allowed') {
        setError(t.auth.errNotAllowed);
      } else {
        setError(err.message || t.auth.errConnection);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleGuest = async () => {
    let guest;
    try {
      guest = await loginAsGuest();
    } catch (err) {
      console.error("Guest sign-in failed:", err);
      setError(t.auth.errConnection);
      return;
    }
    onLoginSuccess(guest);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4 font-sans">
      <div className="mb-8 text-center animate-fade-in-up">
        <div className="flex justify-center mb-3">
          <button
            onClick={toggleLang}
            className="text-xs font-bold px-3 py-1.5 bg-white border border-slate-200 rounded-full text-slate-500 hover:bg-slate-100 transition-colors shadow-sm"
          >
            {lang === 'th' ? '🇬🇧 English' : '🇹🇭 ภาษาไทย'}
          </button>
        </div>
        <h1 className="text-4xl font-extrabold text-blue-900 font-display mb-2">CodeGuru AI</h1>
        <p className="text-slate-500">{t.auth.subtitle}</p>
      </div>

      <div className="bg-white p-8 rounded-2xl shadow-xl w-full max-w-md border border-slate-100 animate-fade-in">
        {mode !== 'FORGOT' && (
          <div className="flex gap-4 mb-8 p-1 bg-slate-100 rounded-xl">
            <button
              onClick={() => { setMode('LOGIN'); setError(''); setSuccess(''); }}
              className={`flex-1 py-2 text-sm font-bold rounded-lg transition-all ${mode === 'LOGIN' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
            >
              {t.auth.login}
            </button>
            <button
              onClick={() => { setMode('REGISTER'); setError(''); setSuccess(''); }}
              className={`flex-1 py-2 text-sm font-bold rounded-lg transition-all ${mode === 'REGISTER' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
            >
              {t.auth.register}
            </button>
          </div>
        )}

        {mode === 'FORGOT' && (
          <div className="mb-6">
            <button
              onClick={() => { setMode('LOGIN'); setError(''); setSuccess(''); }}
              className="text-blue-600 text-sm font-bold flex items-center gap-1 hover:underline"
            >
              {t.auth.backToLogin}
            </button>
            <h2 className="text-xl font-bold text-slate-800 mt-4">{t.auth.forgotTitle}</h2>
            <p className="text-slate-500 text-sm">{t.auth.forgotDesc}</p>
          </div>
        )}

        {error && (
          <div className="mb-4 p-3 bg-red-50 border border-red-100 text-red-600 text-sm rounded-lg">
            <div className="flex items-center gap-2 mb-2">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
              {error}
            </div>
            {error === t.auth.errEmailInUse && (
              <button
                onClick={() => { setMode('LOGIN'); setError(''); }}
                className="w-full py-1 bg-white border border-red-200 text-red-600 font-bold rounded-md hover:bg-red-50 transition-colors"
              >
                {t.auth.switchLogin}
              </button>
            )}
          </div>
        )}

        {success && (
          <div className="mb-4 p-3 bg-green-50 border border-green-100 text-green-600 text-sm rounded-lg flex items-center gap-2">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
            {success}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'REGISTER' && (
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">{t.auth.displayName}</label>
              <input
                type="text"
                value={formData.name}
                onChange={e => setFormData({ ...formData, name: e.target.value })}
                className="w-full px-4 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                placeholder={t.auth.displayName}
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">{t.auth.email}</label>
            <input
              type="email"
              value={formData.email}
              onChange={e => setFormData({ ...formData, email: e.target.value })}
              className="w-full px-4 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all"
              placeholder="Email"
              required
            />
          </div>

          {mode !== 'FORGOT' && (
            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="block text-xs font-bold text-slate-700">{t.auth.password}</label>
                {mode === 'LOGIN' && (
                  <button
                    type="button"
                    onClick={() => { setMode('FORGOT'); setError(''); setSuccess(''); }}
                    className="text-[10px] text-blue-600 hover:underline font-bold"
                  >
                    {t.auth.forgotPassword}
                  </button>
                )}
              </div>
              <input
                type="password"
                value={formData.password}
                onChange={e => setFormData({ ...formData, password: e.target.value })}
                className="w-full px-4 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                placeholder="Password"
                required={mode === 'LOGIN' || mode === 'REGISTER'}
                minLength={6}
              />
              {mode === 'REGISTER' && (
                <p className="text-[10px] text-slate-400 mt-1">{t.auth.minLength}</p>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className={`w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl shadow-lg shadow-blue-500/20 transition-all transform hover:scale-[1.02] mt-4 flex items-center justify-center gap-2 ${loading ? 'opacity-70 cursor-not-allowed' : ''}`}
          >
            {loading && <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>}
            {mode === 'LOGIN' ? t.auth.login : mode === 'REGISTER' ? t.auth.signUp : t.auth.sendResetLink}
          </button>
        </form>

        {mode !== 'FORGOT' && (
          <div className="mt-6 pt-6 border-t border-slate-100">
            <button
              onClick={handleGuest}
              className="w-full py-2 text-slate-500 hover:text-slate-800 font-medium text-sm transition-colors flex items-center justify-center gap-2 group"
            >
              {t.auth.continueAsGuest}
              <span className="group-hover:translate-x-1 transition-transform">→</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

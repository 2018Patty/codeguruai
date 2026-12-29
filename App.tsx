
import React, { useState, useEffect } from 'react';
import { Topic, Challenge, LoadingState, User, ResumeState } from './types';
import { generateChallenge, aiErrorMessage } from './services/gemini';
import { TopicCard } from './components/TopicCard';
import { QuizView } from './components/QuizView';
import { AuthView } from './components/AuthView';
import { AdminDashboard } from './components/AdminDashboard';
import { ProfileView } from './components/ProfileView';
import { StudentDashboard, MyHistoryItem } from './components/StudentDashboard';
import { getChatByHistoryId } from './services/chatHistoryService';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from './firebase';
import { getUserProfile, logoutUser, trackAttempt, createHistoryRecord, trackGuestVisit, markQuizResumed, db, onSnapshot } from './services/dataService';
import { doc, collection, query, where, limit } from 'firebase/firestore';
import { QuizHistoryItem } from './types';
import { useLanguage } from './LanguageContext';

const App: React.FC = () => {
  const { lang, toggleLang, t } = useLanguage();
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [view, setView] = useState<'LOGIN' | 'MENU' | 'QUIZ'>('LOGIN');
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [showAdmin, setShowAdmin] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showStudentDashboard, setShowStudentDashboard] = useState(false);
  const [resumeState, setResumeState] = useState<ResumeState | null>(null);
  
  const [currentTopic, setCurrentTopic] = useState<Topic | null>(null);
  const [showDifficultyModal, setShowDifficultyModal] = useState(false);
  const [currentDifficulty, setCurrentDifficulty] = useState<'Beginner' | 'Intermediate' | 'Advanced'>('Beginner');
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [redoUserCode, setRedoUserCode] = useState<string | null>(null);
  const [loading, setLoading] = useState<LoadingState>({ status: 'idle' });

  useEffect(() => {
    let unsubscribeUser: (() => void) | null = null;
    let unsubscribeHistory: (() => void) | null = null;

    const unsubscribeAuth = onAuthStateChanged(auth, async (firebaseUser) => {
      // Guests use anonymous sign-in only to call the AI functions; they have no profile,
      // and handleLoginSuccess already set them up.
      if (firebaseUser?.isAnonymous) {
        setIsAuthReady(true);
        return;
      }
      if (firebaseUser) {
        // Initial fetch to get basic info and history
        const profile = await getUserProfile(firebaseUser.uid);
        if (profile) {
          setCurrentUser(profile);
          setView('MENU');
        }

        // Listen for real-time updates to user document
        unsubscribeUser = onSnapshot(doc(db, 'users', firebaseUser.uid), (doc) => {
          if (doc.exists()) {
            const data = doc.data();
            setCurrentUser(prev => {
              if (!prev) return prev;
              return {
                ...prev,
                stats: {
                  ...prev.stats,
                  totalSolved: data.totalSolved || 0,
                  totalViewed: data.totalViewed || 0,
                }
              };
            });
          }
        }, (error) => {
          console.warn("User profile listener encounter an error:", error);
        });

        // Listen for real-time history updates
        const historyQuery = query(
          collection(db, 'quizHistory'),
          where('uid', '==', firebaseUser.uid),
          limit(50)
        );
        unsubscribeHistory = onSnapshot(historyQuery, (snapshot) => {
          const history = snapshot.docs
            .map(doc => doc.data() as QuizHistoryItem)
            .sort((a, b) => b.timestamp - a.timestamp);
          
          setCurrentUser(prev => {
            if (!prev) return prev;
            return {
              ...prev,
              stats: {
                ...prev.stats,
                history: history
              }
            };
          });
        }, (error) => {
          console.warn("History listener encounter an error:", error);
        });

      } else {
        if (unsubscribeUser) {
          unsubscribeUser();
          unsubscribeUser = null;
        }
        if (unsubscribeHistory) {
          unsubscribeHistory();
          unsubscribeHistory = null;
        }
        setCurrentUser(null);
        setView('LOGIN');
      }
      setIsAuthReady(true);
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeUser) unsubscribeUser();
      if (unsubscribeHistory) unsubscribeHistory();
    };
  }, []);

  // Auth Handlers
  const handleLoginSuccess = (user: User) => {
    if (user.role === 'GUEST') {
      trackGuestVisit();
    }
    setCurrentUser(user);
    setView('MENU');
  };

  const handleLogout = async () => {
    await logoutUser();
    setCurrentUser(null);
    setChallenge(null);
    setShowAdmin(false);
    setShowProfile(false);
    setShowStudentDashboard(false);
    setView('LOGIN');
  };

  // Navigation Handlers
  const handleTopicClick = (topic: Topic) => {
    setCurrentTopic(topic);
    setShowDifficultyModal(true);
  };

  const handleDifficultySelect = async (difficulty: 'Beginner' | 'Intermediate' | 'Advanced') => {
    setShowDifficultyModal(false);
    setCurrentDifficulty(difficulty);
    
    if (currentTopic) {
      await fetchChallenge(currentTopic, difficulty);
    }
  };

  const fetchChallenge = async (topic: Topic, difficulty: string) => {
    const loadingMsg = lang === 'th' ? `กำลังสร้างโจทย์ ${topic} ระดับ ${difficulty}...` : `Generating ${difficulty} ${topic} challenge...`;
    setLoading({ status: 'generating_question', message: loadingMsg });
    try {
      const newChallenge = await generateChallenge(topic, difficulty, lang);
      setResumeState(null);
      setChallenge(newChallenge);
      
      // Track attempt and get historyId
      if (currentUser) {
        const id = await trackAttempt(currentUser, newChallenge);
        setHistoryId(id);
      }

      setView('QUIZ');
      setLoading({ status: 'idle' });
    } catch (error) {
      setLoading({ status: 'error', message: aiErrorMessage(error, t.aiErrors, t.app.errGenerate) });
      setTimeout(() => setLoading({ status: 'idle' }), 6000);
    }
  };

  const handleRegenerate = () => {
    if (currentTopic && currentDifficulty) {
      setRedoUserCode(null);
      fetchChallenge(currentTopic, currentDifficulty);
    }
  };

  const handleBack = () => {
    setView('MENU');
    setChallenge(null);
    setCurrentTopic(null);
    setCurrentDifficulty('Beginner');
    setHistoryId(null);
    setRedoUserCode(null);
    setResumeState(null);
    setShowDifficultyModal(false);
  };

  const handleRedoChallenge = async (historyItem: any) => {
    // If we don't have the full details in history (old records), we can't redo easily
    if (!historyItem.initialCode || !historyItem.requirements) {
      alert(t.app.errNoData);
      return;
    }

    setShowProfile(false);
    setShowStudentDashboard(false);
    setLoading({ status: 'generating_question', message: t.app.loadingRedo });
    
    try {
      const redoChallenge = challengeFromHistory(historyItem);

      setResumeState(null);
      setChallenge(redoChallenge);
      setCurrentTopic(historyItem.topic);
      setCurrentDifficulty(historyItem.difficulty);
      setRedoUserCode(historyItem.userCode || null);

      if (currentUser) {
        const id = await createHistoryRecord(currentUser, redoChallenge);
        setHistoryId(id);
      }

      setView('QUIZ');
      setLoading({ status: 'idle' });
    } catch (error) {
      setLoading({ status: 'error', message: t.app.errLoadQuiz });
      setTimeout(() => setLoading({ status: 'idle' }), 3000);
    }
  };

  // Continue an unfinished exercise on its existing record: same code (Q001), same
  // attempt count, accumulated time, and the earlier chat conversation.
  const handleContinueChallenge = async (item: MyHistoryItem) => {
    if (!currentUser || !item.initialCode || !item.requirements) {
      alert(t.app.errNoData);
      return;
    }

    setShowStudentDashboard(false);
    setLoading({ status: 'generating_question', message: t.app.loadingRedo });

    try {
      const chats = await getChatByHistoryId(currentUser.uid, item.id);
      markQuizResumed(item.id);

      setResumeState({ attempts: item.attempts || 0, timeSpent: item.timeSpent || 0, chats });
      setChallenge(challengeFromHistory(item));
      setCurrentTopic(item.topic);
      setCurrentDifficulty(item.difficulty as 'Beginner' | 'Intermediate' | 'Advanced');
      setRedoUserCode(item.draftCode || item.userCode || null);
      setHistoryId(item.id);

      setView('QUIZ');
      setLoading({ status: 'idle' });
    } catch (error) {
      setLoading({ status: 'error', message: t.app.errLoadQuiz });
      setTimeout(() => setLoading({ status: 'idle' }), 3000);
    }
  };

  if (!isAuthReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  // Render Login
  if (view === 'LOGIN' || !currentUser) {
    return <AuthView onLoginSuccess={handleLoginSuccess} />;
  }

  // Render Quiz
  if (view === 'QUIZ' && challenge) {
    return (
      <QuizView
        challenge={challenge}
        user={currentUser}
        historyId={historyId}
        initialEditorCode={redoUserCode}
        resumeState={resumeState}
        onBack={handleBack}
        onRegenerate={handleRegenerate}
      />
    );
  }

  // Render Menu
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 selection:bg-blue-200 font-sans relative">
      
      {/* Top Bar */}
      <div className="absolute top-0 w-full p-4 flex justify-between items-center z-10">
        <div className="flex gap-2">
          {(currentUser.role === 'ADMIN' || currentUser.username === 'patwarin' || auth.currentUser?.email === 'patwarin@gmail.com') && (
            <button
              onClick={() => setShowAdmin(true)}
              className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-bold shadow-md hover:bg-blue-700 transition-colors"
            >
              {t.app.adminBtn}
            </button>
          )}
          {currentUser.role !== 'GUEST' && (
            <button
              onClick={() => setShowStudentDashboard(true)}
              className="bg-white border border-blue-200 text-blue-700 px-4 py-2 rounded-lg text-sm font-bold shadow-sm hover:bg-blue-50 transition-colors"
            >
              {t.student.openBtn}
            </button>
          )}
          <button
            onClick={toggleLang}
            className="bg-white border border-slate-200 text-slate-600 px-3 py-2 rounded-lg text-sm font-bold shadow-sm hover:bg-slate-50 transition-colors"
            title="Switch Language"
          >
            {lang === 'th' ? '🇬🇧 EN' : '🇹🇭 TH'}
          </button>
        </div>
        <div
          onClick={() => setShowProfile(true)}
          className="flex items-center gap-2 cursor-pointer bg-white px-4 py-2 rounded-full border border-slate-200 shadow-sm hover:shadow-md transition-all"
        >
          <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center font-bold">
            {currentUser.name.charAt(0).toUpperCase()}
          </div>
          <div className="text-sm font-bold text-slate-700">{currentUser.name}</div>
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-6 py-12 pt-24">
        
        {/* Hero Section */}
        <div className="text-center mb-16 space-y-4">
          <div className="inline-flex items-center justify-center p-2 rounded-2xl bg-white border border-slate-200 shadow-sm mb-4">
            <span className="w-3 h-3 rounded-full bg-green-500 animate-pulse mr-2"></span>
            <span className="text-xs font-mono text-slate-500">
               {t.app.greetingPrefix} {currentUser.name} ({currentUser.role === 'GUEST' ? 'Guest' : 'Member'})
            </span>
          </div>
          <h1 className="text-5xl md:text-6xl font-extrabold tracking-tight bg-gradient-to-r from-blue-600 via-blue-700 to-slate-800 bg-clip-text text-transparent font-display">
            CodeGuru AI
          </h1>
          <p className="text-xl text-slate-600 max-w-2xl mx-auto font-sans">
            {t.app.heroSubtitle}
          </p>
        </div>

        {/* Loading Overlay */}
        {loading.status === 'generating_question' && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-white/80 backdrop-blur-sm">
            <div className="text-center p-8 rounded-2xl shadow-xl bg-white border border-slate-100">
              <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
              <h3 className="text-xl font-bold text-slate-900 font-display">{loading.message}</h3>
              <p className="text-slate-500 mt-2 font-sans">{t.app.loadingNeural}</p>
            </div>
          </div>
        )}

        {/* Error Toast */}
        {loading.status === 'error' && (
          <div className="fixed top-6 left-1/2 transform -translate-x-1/2 bg-red-50 border border-red-200 text-red-700 px-6 py-3 rounded-xl shadow-lg z-50 flex items-center gap-3 font-sans">
             <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
             {loading.message}
          </div>
        )}

        {/* Topic Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          <TopicCard
            topic={Topic.HTML}
            description={t.topics.html}
            icon={
              <svg className="w-8 h-8" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 2L2 5v14l10 3 10-3V5L12 2zm0 2.2l7.5 2.2v10.6l-7.5 2.2-7.5-2.2V6.4L12 4.2zM8 10h8v2H8v-2zm0 4h8v2H8v-2z"/>
              </svg>
            }
            onClick={handleTopicClick}
          />
          <TopicCard
            topic={Topic.CSS}
            description={t.topics.css}
            icon={
              <svg className="w-8 h-8" viewBox="0 0 24 24" fill="currentColor">
                 <path d="M1.5 0h21l-1.91 21.563L11.977 24l-8.565-2.438L1.5 0zm17.09 4.413L5.41 4.41l.213 2.622 10.125.002-.255 2.716h-9.75l.24 2.573h9.263l-.59 6.257-2.689.737-2.686-.737-.176-1.985H6.626l.3 4.296 4.996 1.383 4.99-1.383 1.14-12.012H5.16l-.208-2.47h13.804l-.156-2.003z"/>
              </svg>
            }
            onClick={handleTopicClick}
          />
          <TopicCard
            topic={Topic.JAVASCRIPT}
            description={t.topics.js}
            icon={
               <svg className="w-8 h-8" viewBox="0 0 24 24" fill="currentColor">
                 <path d="M0 0h24v24H0V0zm22.034 18.276c-.175-1.095-.888-2.015-3.003-2.873-.736-.345-1.554-.585-1.797-1.14-.091-.33-.105-.51-.046-.705.15-.646.915-.84 1.515-.66.39.12.75.42.976.9 1.034-.676 1.034-.676 1.755-1.125-.27-.42-.404-.601-.586-.78-.63-.705-1.469-1.065-2.834-1.034l-.705.089c-.725.165-1.306.57-1.62 1.108-.435.766-.675 1.561-.375 2.432.36 1.05 1.606 1.694 2.702 2.158l.496.196c.554.225 1.228.465 1.273.974.03.405-.194.795-.793.87-.525.06-1.155-.12-1.606-.525l-1.439 1.185c.24.405.69.81 1.2.975.494.165.959.225 1.693.165 1.888-.18 2.893-1.155 2.968-2.128.03-.42-.12-.81-.253-1.095zM12.116 8.962l-1.62 1.155c.315.615.15 1.561.09 2.176l-.105 4.048h2.698V8.978c-.285-.105-.75-.075-1.064-.015z" />
               </svg>
            }
            onClick={handleTopicClick}
          />
          <TopicCard
            topic={Topic.REACT}
            description={t.topics.react}
            icon={
               <svg className="w-8 h-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                 <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/>
                 <ellipse cx="12" cy="12" rx="10" ry="4.5" />
                 <ellipse cx="12" cy="12" rx="10" ry="4.5" transform="rotate(60 12 12)" />
                 <ellipse cx="12" cy="12" rx="10" ry="4.5" transform="rotate(120 12 12)" />
               </svg>
            }
            onClick={handleTopicClick}
          />
        </div>

        {/* Footer */}
        <footer className="mt-24 border-t border-slate-200 pt-8 text-center text-slate-500 text-sm font-sans">
          <p>{t.app.footer}</p>
        </footer>
      </div>

      {/* Difficulty Modal */}
      {showDifficultyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full overflow-hidden scale-100 transform transition-all">
            <div className="p-6 bg-slate-50 border-b border-slate-100">
              <h3 className="text-xl font-bold text-slate-800 font-display">{t.difficulty.title}</h3>
              <p className="text-slate-500 text-sm mt-1">{t.difficulty.topicLabel} {currentTopic}</p>
            </div>
            <div className="p-6 space-y-3">
              <button
                onClick={() => handleDifficultySelect('Beginner')}
                className="w-full flex items-center p-4 rounded-xl border border-slate-200 hover:border-green-500 hover:bg-green-50 transition-all group"
              >
                <div className="w-10 h-10 rounded-full bg-green-100 text-green-600 flex items-center justify-center mr-4 group-hover:scale-110 transition-transform">
                  <span className="font-bold text-lg">1</span>
                </div>
                <div className="text-left">
                  <div className="font-bold text-slate-800 group-hover:text-green-700">{t.difficulty.beginnerLabel}</div>
                  <div className="text-xs text-slate-500">{t.difficulty.beginnerDesc}</div>
                </div>
              </button>

              <button
                onClick={() => handleDifficultySelect('Intermediate')}
                className="w-full flex items-center p-4 rounded-xl border border-slate-200 hover:border-yellow-500 hover:bg-yellow-50 transition-all group"
              >
                <div className="w-10 h-10 rounded-full bg-yellow-100 text-yellow-600 flex items-center justify-center mr-4 group-hover:scale-110 transition-transform">
                  <span className="font-bold text-lg">2</span>
                </div>
                <div className="text-left">
                  <div className="font-bold text-slate-800 group-hover:text-yellow-700">{t.difficulty.intermediateLabel}</div>
                  <div className="text-xs text-slate-500">{t.difficulty.intermediateDesc}</div>
                </div>
              </button>

              <button
                onClick={() => handleDifficultySelect('Advanced')}
                className="w-full flex items-center p-4 rounded-xl border border-slate-200 hover:border-red-500 hover:bg-red-50 transition-all group"
              >
                <div className="w-10 h-10 rounded-full bg-red-100 text-red-600 flex items-center justify-center mr-4 group-hover:scale-110 transition-transform">
                  <span className="font-bold text-lg">3</span>
                </div>
                <div className="text-left">
                  <div className="font-bold text-slate-800 group-hover:text-red-700">{t.difficulty.advancedLabel}</div>
                  <div className="text-xs text-slate-500">{t.difficulty.advancedDesc}</div>
                </div>
              </button>
            </div>
            <div className="p-4 border-t border-slate-100 bg-slate-50 flex justify-end">
              <button
                onClick={() => setShowDifficultyModal(false)}
                className="px-4 py-2 text-slate-500 hover:text-slate-800 font-bold text-sm transition-colors"
              >
                {t.difficulty.cancel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Modal */}
      {showAdmin && <AdminDashboard onClose={() => setShowAdmin(false)} />}
      
      {/* Student back office */}
      {showStudentDashboard && (
        <StudentDashboard
          user={currentUser}
          onClose={() => setShowStudentDashboard(false)}
          onContinue={handleContinueChallenge}
          onRedo={handleRedoChallenge}
        />
      )}

      {/* Profile Modal */}
      {showProfile && (
        <ProfileView 
          user={currentUser} 
          onClose={() => setShowProfile(false)} 
          onLogout={handleLogout}
          onRedoChallenge={handleRedoChallenge}
        />
      )}

    </div>
  );
};

export default App;

// Rebuilds a Challenge from a stored quizHistory record (redo / continue).
// expectedOutputImage is not stored in Firestore (1MB limit), so it is absent here.
function challengeFromHistory(item: any): Challenge {
  return {
    topic: item.topic,
    title: item.title,
    description: item.description || "",
    difficulty: item.difficulty,
    initialCode: item.initialCode,
    requirements: item.requirements,
    expectedOutput: item.expectedOutput || "",
    expectedOutputImage: item.expectedOutputImage
  };
}


import React, { useState, useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import { Challenge, EvaluationResult, LoadingState, User, ResumeState } from '../types';
import { CodeEditor } from './CodeEditor';
import { evaluateSubmission, generateSpeech, aiErrorMessage } from '../services/gemini';
import { updateQuizResult, saveQuizProgress } from '../services/dataService';
import { saveFeedback } from '../services/feedbackService';
import { ChatWidget } from './ChatWidget';
import { useLanguage } from '../LanguageContext';

interface QuizViewProps {
  challenge: Challenge;
  user: User;
  historyId: string | null;
  initialEditorCode?: string | null;
  resumeState?: ResumeState | null; // Set when continuing an unfinished exercise
  onBack: () => void;
  onRegenerate: () => void;
}

export const QuizView: React.FC<QuizViewProps> = ({ challenge, user, historyId, initialEditorCode, resumeState, onBack, onRegenerate }) => {
  const { lang, t } = useLanguage();
  const [code, setCode] = useState(initialEditorCode ?? challenge.initialCode);
  const [loading, setLoading] = useState<LoadingState>({ status: 'idle' });
  const [result, setResult] = useState<EvaluationResult | null>(null);
  const [scoreSaved, setScoreSaved] = useState(false);
  const [attempts, setAttempts] = useState(resumeState?.attempts ?? 0);
  const [startTime, setStartTime] = useState(Date.now());
  const [isImageZoomed, setIsImageZoomed] = useState(false);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  const [isSavingProgress, setIsSavingProgress] = useState(false);
  // Seconds spent in earlier sessions of this exercise (when continuing it later)
  const priorTimeRef = useRef(resumeState?.timeSpent ?? 0);

  const elapsedSeconds = () => priorTimeRef.current + Math.floor((Date.now() - startTime) / 1000);

  // Audio state
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isGeneratingAudio, setIsGeneratingAudio] = useState(false);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioSourceRef = useRef<AudioBufferSourceNode | null>(null);

  // Reset state when challenge changes
  useEffect(() => {
    setCode(initialEditorCode ?? challenge.initialCode);
    setResult(null);
    setScoreSaved(false);
    setAttempts(resumeState?.attempts ?? 0);
    priorTimeRef.current = resumeState?.timeSpent ?? 0;
    setStartTime(Date.now());
    setLoading({ status: 'idle' });
    stopAudio();
  }, [challenge]);

  // Reset error state when code changes
  useEffect(() => {
    if (loading.status === 'error') {
      setLoading({ status: 'idle' });
    }
  }, [code]);

  // Clean up audio on unmount
  useEffect(() => {
    return () => {
      stopAudio();
      if (audioContextRef.current) {
        audioContextRef.current.close();
      }
    };
  }, []);

  const stopAudio = () => {
    if (audioSourceRef.current) {
      try {
        audioSourceRef.current.stop();
      } catch (e) {
        // Ignore errors if already stopped
      }
      audioSourceRef.current = null;
    }
    setIsSpeaking(false);
  };

  const handlePlayAudio = async () => {
    if (!result?.feedback) return;
    
    if (isSpeaking) {
      stopAudio();
      return;
    }

    setIsGeneratingAudio(true);

    try {
      // 1. Generate Speech
      const base64Audio = await generateSpeech(result.feedback);
      if (!base64Audio) throw new Error("No audio generated");

      // 2. Initialize Audio Context
      if (!audioContextRef.current || audioContextRef.current.state === 'closed') {
        audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({sampleRate: 24000});
      }

      // 3. Decode PCM Data
      const audioBytes = decodeBase64(base64Audio);
      const audioBuffer = await decodeAudioData(audioBytes, audioContextRef.current, 24000, 1);

      // 4. Play
      const source = audioContextRef.current.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(audioContextRef.current.destination);
      source.onended = () => setIsSpeaking(false);
      
      audioSourceRef.current = source;
      source.start();
      setIsSpeaking(true);

    } catch (error) {
      console.error("Failed to play audio:", error);
      alert(aiErrorMessage(error, t.aiErrors, "ไม่สามารถเล่นเสียงได้ในขณะนี้"));
    } finally {
      setIsGeneratingAudio(false);
    }
  };

  const handleSubmit = async () => {
    if (!code.trim()) return;
    setLoading({ status: 'evaluating', message: t.quiz.analyzing });
    setResult(null);
    stopAudio();

    const currentAttempts = attempts + 1;
    setAttempts(currentAttempts);
    // Capture what was submitted and when, before the evaluation round-trip
    const submittedCode = code;
    const submittedAt = Date.now();

    try {
      const evaluation = await evaluateSubmission(challenge, code, lang);
      setResult(evaluation);
      setLoading({ status: 'idle' });

      // Persist this attempt's AI feedback, linked to the quizHistory record via historyId
      await saveFeedback(user, historyId, challenge, evaluation, currentAttempts, submittedCode, submittedAt);

      // Save result if correct and not already saved
      if (evaluation.isCorrect && !scoreSaved) {
        const timeSpent = elapsedSeconds();
        await updateQuizResult(user, historyId, challenge.topic, challenge.title, challenge.description, challenge.difficulty, true, currentAttempts, timeSpent, evaluation.usage, challenge, code, evaluation.correctedCode);
        setScoreSaved(true);
      } else if (!evaluation.isCorrect) {
        const timeSpent = elapsedSeconds();
        await updateQuizResult(user, historyId, challenge.topic, challenge.title, challenge.description, challenge.difficulty, false, currentAttempts, timeSpent, evaluation.usage, challenge, code, evaluation.correctedCode);
      }

    } catch (error) {
      setLoading({ status: 'error', message: aiErrorMessage(error, t.aiErrors, t.quiz.evalError) });
    }
  };

  // Closing is always allowed; an unfinished exercise asks first and keeps the draft
  const requestClose = () => {
    if (scoreSaved) {
      onBack();
    } else {
      setShowCloseConfirm(true);
    }
  };

  const saveProgress = async () => {
    if (historyId && !scoreSaved) {
      await saveQuizProgress(historyId, code, elapsedSeconds());
    }
  };

  const confirmClose = async () => {
    setIsSavingProgress(true);
    stopAudio();
    await saveProgress();
    setIsSavingProgress(false);
    setShowCloseConfirm(false);
    onBack();
  };

  const handleRegenerate = async () => {
    stopAudio();
    await saveProgress();
    onRegenerate();
  };

  return (
    <div className="flex flex-col h-screen max-h-screen bg-slate-50 text-slate-900 overflow-hidden font-sans relative">
      {/* Header */}
      <header className="h-16 border-b border-slate-200 flex items-center justify-between px-6 bg-white">
        <div className="flex items-center gap-4">
          <button 
            onClick={requestClose}
            className="p-2 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-blue-600 transition-colors font-display"
          >
            {t.quiz.back}
          </button>
          <div className="font-display flex items-center gap-2">
            <span className="px-2 py-0.5 rounded text-xs font-bold bg-blue-50 text-blue-600 border border-blue-100">
              {challenge.topic}
            </span>
            <span className={`px-2 py-0.5 rounded text-xs font-bold border ${
              challenge.difficulty === 'Beginner' ? 'bg-green-50 text-green-600 border-green-100' :
              challenge.difficulty === 'Intermediate' ? 'bg-yellow-50 text-yellow-600 border-yellow-100' :
              'bg-red-50 text-red-600 border-red-100'
            }`}>
              {challenge.difficulty}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {scoreSaved && (
             <span className="text-green-600 text-xs font-bold bg-green-50 px-2 py-1 rounded animate-fade-in flex items-center gap-1">
               <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
               {t.quiz.completed}
             </span>
          )}
          <button
            onClick={handleRegenerate}
            disabled={loading.status === 'evaluating'}
            className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-bold bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-blue-600 transition-all font-display shadow-sm"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
            {t.quiz.randomize}
          </button>
          <button
            onClick={requestClose}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-white border border-slate-200 text-slate-600 hover:bg-red-50 hover:border-red-200 hover:text-red-600 transition-all font-display shadow-sm"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
            {t.quiz.closeQuiz}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 flex overflow-hidden">
        
        {/* Left Panel: Problem & Feedback */}
        <div className="w-1/2 flex flex-col border-r border-slate-200 bg-white">
          <div className="flex-1 overflow-y-auto p-6 scrollbar-thin">
            <h1 className="text-2xl font-bold mb-4 text-slate-800 font-display">{challenge.title}</h1>
            <div className="prose prose-slate prose-sm max-w-none text-slate-600 mb-8 font-sans">
              <p>{challenge.description}</p>
              
              <h4 className="text-slate-800 font-bold mt-4 mb-2 font-display">{t.quiz.requirements}</h4>
              <ul className="list-disc pl-5 space-y-1 mb-6">
                {challenge.requirements.map((req, i) => (
                  <li key={i}>{req}</li>
                ))}
              </ul>

              <div className="bg-blue-50 border border-blue-100 rounded-xl p-4 mb-6">
                <h4 className="text-blue-800 font-bold mb-2 font-display text-sm uppercase tracking-wide flex items-center gap-2">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                  {t.quiz.expectedOutput}
                </h4>
                <p className="text-blue-900 text-sm mb-3">{challenge.expectedOutput}</p>
                {challenge.expectedOutputImage && (
                  <>
                    <div className="rounded-lg overflow-hidden border border-blue-200 shadow-sm bg-white">
                      <img
                        src={challenge.expectedOutputImage}
                        alt="ตัวอย่างผลลัพธ์"
                        className="w-full h-auto object-contain max-h-64 cursor-zoom-in"
                        onClick={() => setIsImageZoomed(true)}
                      />
                    </div>
                    <div className="flex gap-2 mt-2">
                      <button
                        onClick={() => setIsImageZoomed(true)}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-blue-600 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0zM10 7v3m0 0v3m0-3h3m-3 0H7" /></svg>
                        {t.quiz.zoomImage}
                      </button>
                      <a
                        href={challenge.expectedOutputImage}
                        download={`${challenge.title}-expected-output.png`}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-600 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                        {t.quiz.saveImage}
                      </a>
                    </div>
                  </>
                )}
              </div>
            </div>

            {loading.status === 'evaluating' && (
              <div className="flex flex-col items-center justify-center p-8 border border-slate-200 rounded-xl bg-slate-50 animate-pulse">
                <div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mb-4"></div>
                <p className="text-blue-600 font-mono text-sm">{loading.message}</p>
              </div>
            )}

            {result && (
              <div className={`mt-6 rounded-xl border p-6 animate-fade-in ${
                 result.isCorrect ? 'border-green-200 bg-green-50' : 'border-red-200 bg-red-50'
              }`}>
                <div className="flex items-center justify-between mb-4">
                  <h3 className={`text-lg font-bold flex items-center gap-2 font-display ${result.isCorrect ? 'text-green-700' : 'text-red-700'}`}>
                    {result.isCorrect ? (
                      <>
                        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                        {t.quiz.correct}
                      </>
                    ) : (
                      <>
                        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                        {t.quiz.incorrect}
                      </>
                    )}
                  </h3>
                  
                  {/* Listen Button */}
                  <button
                    onClick={handlePlayAudio}
                    disabled={isGeneratingAudio}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                      isSpeaking 
                        ? 'bg-red-100 text-red-600 border border-red-200 hover:bg-red-200' 
                        : 'bg-blue-100 text-blue-600 border border-blue-200 hover:bg-blue-200'
                    }`}
                  >
                    {isGeneratingAudio ? (
                      <span className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin"></span>
                    ) : isSpeaking ? (
                      <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8 7a1 1 0 00-1 1v4a1 1 0 001 1h4a1 1 0 001-1V8a1 1 0 00-1-1H8z" clipRule="evenodd" /></svg>
                    ) : (
                      <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M9.383 3.076A1 1 0 0110 4v12a1 1 0 01-1.707.707L4.586 13H2a1 1 0 01-1-1V8a1 1 0 011-1h2.586l3.707-3.707a1 1 0 011.09-.217zM14.657 2.929a1 1 0 011.414 0A9.972 9.972 0 0119 10a9.972 9.972 0 01-2.929 7.071 1 1 0 01-1.414-1.414A7.971 7.971 0 0017 10c0-2.21-.894-4.208-2.343-5.657a1 1 0 010-1.414zm-2.829 2.828a1 1 0 011.415 0A5.983 5.983 0 0115 10a5.984 5.984 0 01-1.757 4.243 1 1 0 01-1.415-1.415A3.984 3.984 0 0013 10a3.983 3.983 0 00-1.172-2.828 1 1 0 010-1.414z" clipRule="evenodd" /></svg>
                    )}
                    {isSpeaking ? t.quiz.stopAudio : t.quiz.listenTutor}
                  </button>
                </div>
                
                <div className="prose prose-slate prose-sm max-w-none mb-6 font-sans">
                  <ReactMarkdown>{result.feedback}</ReactMarkdown>
                </div>

                {!result.isCorrect && result.errorLines.length > 0 && (
                  <div className="mb-4 text-sm text-red-600 font-mono bg-red-100 p-2 rounded border border-red-200">
                    {t.quiz.errorAtLine} {result.errorLines.join(', ')}
                  </div>
                )}

                {result.sources && result.sources.length > 0 && (
                  <div className="mt-4 pt-4 border-t border-slate-300">
                    <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2 font-display">
                      {t.quiz.references}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {result.sources.map((source, idx) => (
                        <a 
                          key={idx}
                          href={source.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white hover:bg-blue-50 border border-slate-300 hover:border-blue-500 text-xs text-blue-600 transition-all font-sans shadow-sm"
                        >
                          <span className="truncate max-w-[150px]">{source.title || 'เอกสารประกอบ'}</span>
                          <span className="text-slate-400">↗</span>
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
          
          <div className="p-4 border-t border-slate-200 bg-slate-50">
             {result && result.isCorrect ? (
               <button
                onClick={onBack}
                className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl transition-all shadow-lg shadow-blue-500/20 font-display text-lg"
               >
                 {t.quiz.nextChallenge}
               </button>
             ) : (
                <button
                onClick={handleSubmit}
                disabled={loading.status === 'evaluating' || !code.trim()}
                className="w-full py-3 bg-slate-800 text-white hover:bg-slate-700 disabled:bg-slate-300 disabled:text-slate-500 font-bold rounded-xl transition-all font-display text-lg shadow-md"
              >
                {loading.status === 'evaluating' ? t.quiz.processing : t.quiz.submit}
              </button>
             )}
          </div>
        </div>

        {/* Right Panel: Code Editor */}
        <div className="w-1/2 bg-slate-900 flex flex-col border-l border-slate-200">
          <CodeEditor 
            code={code} 
            onChange={setCode} 
            language={challenge.topic.toLowerCase()} 
            errorLines={result?.errorLines}
          />
        </div>
      </div>
      
      {/* AI Chatbot Widget */}
      {/* Keyed by exercise so each exercise has its own conversation */}
      <ChatWidget
        key={historyId ?? 'guest'}
        challenge={challenge}
        currentCode={code}
        user={user}
        historyId={historyId}
        initialChats={resumeState?.chats}
      />

      {/* Close confirmation for an unfinished exercise */}
      {showCloseConfirm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full overflow-hidden">
            <div className="p-6">
              <h3 className="text-lg font-bold text-slate-800 font-display mb-2">{t.quiz.closeTitle}</h3>
              <p className="text-sm text-slate-600">{historyId ? t.quiz.closeMsgSaved : t.quiz.closeMsgGuest}</p>
            </div>
            <div className="p-4 border-t border-slate-100 bg-slate-50 flex justify-end gap-2">
              <button
                onClick={() => setShowCloseConfirm(false)}
                disabled={isSavingProgress}
                className="px-4 py-2 text-slate-600 hover:text-slate-900 font-bold text-sm rounded-lg transition-colors"
              >
                {t.quiz.keepWorking}
              </button>
              <button
                onClick={confirmClose}
                disabled={isSavingProgress}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white font-bold text-sm rounded-lg transition-colors"
              >
                {isSavingProgress ? t.quiz.saving : (historyId ? t.quiz.closeConfirm : t.quiz.closeConfirmGuest)}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Image Zoom Modal */}
      {isImageZoomed && challenge.expectedOutputImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          onClick={() => setIsImageZoomed(false)}
        >
          <div className="relative max-w-5xl w-full" onClick={e => e.stopPropagation()}>
            <img
              src={challenge.expectedOutputImage}
              alt="ตัวอย่างผลลัพธ์"
              className="w-full h-auto rounded-xl shadow-2xl"
            />
            <div className="absolute top-3 right-3 flex gap-2">
              <a
                href={challenge.expectedOutputImage}
                download={`${challenge.title}-expected-output.png`}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-white text-slate-700 hover:bg-slate-100 rounded-lg shadow transition-colors"
                onClick={e => e.stopPropagation()}
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                {t.quiz.saveImage}
              </a>
              <button
                onClick={() => setIsImageZoomed(false)}
                className="p-1.5 bg-white text-slate-700 hover:bg-slate-100 rounded-lg shadow transition-colors"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// --- Helpers for PCM Audio ---
function decodeBase64(base64: string) {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

async function decodeAudioData(
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate: number,
  numChannels: number,
): Promise<AudioBuffer> {
  const dataInt16 = new Int16Array(data.buffer);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);

  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) {
      channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
    }
  }
  return buffer;
}

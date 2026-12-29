
import React, { useState, useRef, useEffect } from 'react';
import ReactMarkdown from 'react-markdown';
import { ChatMessage, Challenge, User, ChatRecord } from '../types';
import { getChatResponse, aiErrorMessage } from '../services/gemini';
import { saveChatExchange } from '../services/chatHistoryService';
import { useLanguage } from '../LanguageContext';

interface ChatWidgetProps {
  challenge: Challenge;
  currentCode: string;
  user: User;
  historyId: string | null; // Links every saved question/answer to the current exercise
  initialChats?: ChatRecord[]; // Earlier conversation when continuing an unfinished exercise
}

export const ChatWidget: React.FC<ChatWidgetProps> = ({ challenge, currentCode, user, historyId, initialChats }) => {
  const { lang, t } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      role: 'model',
      text: t.chat.greeting,
      timestamp: Date.now()
    },
    ...(initialChats || []).flatMap(c => [
      { role: 'user' as const, text: c.question, timestamp: c.questionTimestamp },
      { role: 'model' as const, text: c.answer, timestamp: c.answerTimestamp }
    ])
  ]);
  const [inputValue, setInputValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Number of questions asked for this exercise so far. The widget is keyed by historyId,
  // so it remounts per exercise; a continued exercise keeps counting from its earlier chats.
  const questionCountRef = useRef(
    (initialChats || []).reduce((max, c) => Math.max(max, c.messageNumber), 0)
  );

  // Update greeting message when language changes
  useEffect(() => {
    setMessages(prev => {
      if (prev.length > 0 && prev[0].role === 'model') {
        const updated = [...prev];
        updated[0] = { ...updated[0], text: t.chat.greeting };
        return updated;
      }
      return prev;
    });
  }, [lang]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
    }
  }, [messages, isOpen]);

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 150) + 'px';
    }
  }, [inputValue]);

  const handleSendMessage = async () => {
    if (!inputValue.trim() || isLoading) return;

    const userMsg: ChatMessage = {
      role: 'user',
      text: inputValue,
      timestamp: Date.now()
    };

    setMessages(prev => [...prev, userMsg]);
    setInputValue('');
    setIsLoading(true);

    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }

    try {
      const historyForApi = messages.filter(m => !m.isError);

      const { text: responseText, usage } = await getChatResponse(
        historyForApi,
        userMsg.text,
        { challenge, currentCode },
        lang
      );

      const botMsg: ChatMessage = {
        role: 'model',
        text: responseText,
        timestamp: Date.now()
      };

      setMessages(prev => [...prev, botMsg]);

      questionCountRef.current += 1;
      saveChatExchange(
        user,
        historyId,
        challenge,
        questionCountRef.current,
        userMsg.text,
        responseText,
        userMsg.timestamp,
        botMsg.timestamp,
        currentCode,
        usage
      );
    } catch (error) {
      console.error("Chat Error", error);
      // Shown in the chat only; not saved to chatHistory, since it isn't an AI answer
      setMessages(prev => [...prev, {
        role: 'model',
        text: `⚠️ ${aiErrorMessage(error, t.aiErrors, 'เกิดข้อผิดพลาดในการเชื่อมต่อกับ AI Chatbot')}`,
        timestamp: Date.now(),
        isError: true
      }]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  return (
    <div className={`fixed bottom-6 right-6 z-50 flex flex-col items-end font-sans transition-all duration-300 ${isOpen ? 'w-96 sm:w-[450px]' : 'w-auto'}`}>

      {/* Chat Window */}
      {isOpen && (
        <div className="w-full h-[600px] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden mb-4 animate-fade-in-up">
          {/* Header */}
          <div className="bg-gradient-to-r from-blue-600 to-blue-700 p-4 flex items-center justify-between text-white shadow-sm z-10">
            <div className="flex items-center gap-2">
              <div className="bg-white/20 p-1.5 rounded-lg">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" /></svg>
              </div>
              <div>
                <h3 className="font-bold text-sm font-display">{t.chat.title}</h3>
                <p className="text-[10px] text-blue-100 opacity-90">{t.chat.subtitle}</p>
              </div>
            </div>
            <button
              onClick={() => setIsOpen(false)}
              className="text-blue-100 hover:text-white transition-colors p-1 hover:bg-white/10 rounded-full"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-4 bg-slate-50 space-y-4 scrollbar-thin">
            {messages.map((msg, idx) => (
              <div key={idx} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[90%] rounded-2xl p-3 text-sm leading-relaxed shadow-sm ${
                    msg.role === 'user'
                      ? 'bg-blue-600 text-white rounded-br-none'
                      : 'bg-white text-slate-700 border border-slate-200 rounded-bl-none'
                  }`}
                >
                  <ReactMarkdown
                    components={{
                      code({node, className, children, ...props}) {
                        const match = /language-(\w+)/.exec(className || '')
                        const isInline = !match && !String(children).includes('\n');

                        return isInline ? (
                          <code className="bg-black/10 rounded px-1 py-0.5 text-xs font-mono" {...props}>
                            {children}
                          </code>
                        ) : (
                          <div className="my-2 rounded-lg overflow-hidden bg-slate-900 text-slate-200 p-2 text-xs font-mono overflow-x-auto border border-slate-700">
                             <code className={className} {...props}>
                                {children}
                             </code>
                          </div>
                        )
                      }
                    }}
                  >
                    {msg.text}
                  </ReactMarkdown>
                </div>
              </div>
            ))}
            {isLoading && (
              <div className="flex justify-start">
                <div className="bg-white text-slate-500 border border-slate-200 rounded-2xl rounded-bl-none p-3 shadow-sm flex items-center gap-2">
                  <div className="w-2 h-2 bg-slate-400 rounded-full animate-bounce"></div>
                  <div className="w-2 h-2 bg-slate-400 rounded-full animate-bounce delay-75"></div>
                  <div className="w-2 h-2 bg-slate-400 rounded-full animate-bounce delay-150"></div>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Input */}
          <div className="p-3 bg-white border-t border-slate-200">
            <div className="flex items-end gap-2 bg-slate-100 rounded-xl p-2 border border-slate-200 focus-within:border-blue-400 focus-within:ring-1 focus-within:ring-blue-400 transition-all">
              <textarea
                ref={textareaRef}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={t.chat.placeholder}
                className="flex-1 bg-transparent border-0 p-1 text-sm resize-none focus:ring-0 text-slate-800 placeholder-slate-400 max-h-[150px] overflow-y-auto"
                rows={1}
                disabled={isLoading}
              />
              <button
                onClick={handleSendMessage}
                disabled={!inputValue.trim() || isLoading}
                className="p-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed transition-colors shadow-sm mb-0.5"
              >
                {isLoading ? (
                   <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                ) : (
                   <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" /></svg>
                )}
              </button>
            </div>
             <div className="text-[10px] text-slate-400 mt-1 text-right pr-1">
               {t.chat.shiftEnter}
             </div>
          </div>
        </div>
      )}

      {/* Toggle Button */}
      <button
        onClick={() => setIsOpen(!isOpen)}
        className={`flex items-center justify-center w-14 h-14 rounded-full shadow-lg hover:shadow-xl hover:scale-105 transition-all duration-300 relative ${isOpen ? 'bg-slate-700 text-white rotate-90' : 'bg-blue-600 text-white'}`}
      >
        {isOpen ? (
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
        ) : (
          <>
            <span className="absolute top-0 right-0 -mt-1 -mr-1 w-3 h-3 bg-red-500 rounded-full border-2 border-white animate-pulse"></span>
            <svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" /></svg>
          </>
        )}
      </button>
    </div>
  );
};

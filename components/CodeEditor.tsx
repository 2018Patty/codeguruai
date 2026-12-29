
import React, { useRef, useState, useMemo } from 'react';
import Prism from 'prismjs';
import 'prismjs/components/prism-markup';
import 'prismjs/components/prism-css';
import 'prismjs/components/prism-clike';
import 'prismjs/components/prism-javascript';
import 'prismjs/components/prism-jsx';
import 'prismjs/themes/prism-tomorrow.css';

// Maps the `language` prop (derived from Topic, e.g. "html" / "reactjs") to a Prism grammar
const PRISM_LANGUAGE_MAP: Record<string, string> = {
  html: 'markup',
  css: 'css',
  javascript: 'javascript',
  js: 'javascript',
  reactjs: 'jsx',
  jsx: 'jsx',
};

interface CodeEditorProps {
  code: string;
  onChange: (value: string) => void;
  language: string;
  readOnly?: boolean;
  errorLines?: number[];
}

export const CodeEditor: React.FC<CodeEditorProps> = ({ code, onChange, language, readOnly = false, errorLines = [] }) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const highlightRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  const handleScroll = () => {
    if (textareaRef.current && highlightRef.current) {
      highlightRef.current.scrollTop = textareaRef.current.scrollTop;
      highlightRef.current.scrollLeft = textareaRef.current.scrollLeft;
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy code:', err);
    }
  };

  const lines = code.split('\n');

  const prismLang = PRISM_LANGUAGE_MAP[language.toLowerCase()] || 'markup';
  const grammar = Prism.languages[prismLang] || Prism.languages.markup;

  const highlightedLines = useMemo(
    () => lines.map(line => (line ? Prism.highlight(line, grammar, prismLang) : '')),
    [code, prismLang]
  );

  return (
    <div className="relative w-full h-full flex flex-col text-sm bg-slate-900">
      <div className="flex items-center justify-between px-4 py-2 bg-slate-800 border-b border-slate-700 text-xs text-slate-300 select-none font-display">
        <span className="uppercase font-bold tracking-wider text-blue-400">{language}</span>
        <div className="flex items-center gap-3">
          <span>{readOnly ? 'อ่านอย่างเดียว' : 'แก้ไขโค้ด'}</span>
          <button
            onClick={handleCopy}
            className={`flex items-center gap-1.5 px-2 py-1 rounded transition-all duration-200 ${
              copied 
                ? 'bg-green-500/20 text-green-400' 
                : 'hover:bg-slate-700 text-slate-400 hover:text-white'
            }`}
            title="Copy to clipboard"
          >
            {copied ? (
              <>
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
                <span>คัดลอกแล้ว</span>
              </>
            ) : (
              <>
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                <span>คัดลอกโค้ด</span>
              </>
            )}
          </button>
        </div>
      </div>
      
      <div className="relative flex-1 overflow-hidden group">
        {/* Highlight Layer */}
        <div
          ref={highlightRef}
          className="absolute inset-0 p-4 font-mono text-sm leading-relaxed whitespace-pre overflow-hidden pointer-events-none select-none text-slate-200"
          aria-hidden="true"
        >
          {lines.map((line, i) => (
            <div
              key={i}
              className={`min-w-full ${errorLines.includes(i + 1) ? 'bg-red-900/40 shadow-[0_0_0_2px_rgba(239,68,68,0.4)_inset]' : ''}`}
              dangerouslySetInnerHTML={{ __html: highlightedLines[i] || ' ' }}
            />
          ))}
        </div>

        {/* Textarea Layer */}
        <textarea
          ref={textareaRef}
          value={code}
          onChange={(e) => onChange(e.target.value)}
          onScroll={handleScroll}
          readOnly={readOnly}
          spellCheck={false}
          className={`relative z-10 w-full h-full p-4 bg-transparent text-transparent caret-white resize-none focus:outline-none focus:ring-0 font-mono text-sm leading-relaxed whitespace-pre overflow-auto ${
            readOnly ? 'opacity-80 cursor-default' : ''
          }`}
          style={{ tabSize: 2 }}
        />
      </div>
    </div>
  );
};

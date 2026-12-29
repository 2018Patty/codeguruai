import React from 'react';
import { Topic } from '../types';
import { useLanguage } from '../LanguageContext';

interface TopicCardProps {
  topic: Topic;
  icon: React.ReactNode;
  onClick: (topic: Topic) => void;
  description: string;
}

export const TopicCard: React.FC<TopicCardProps> = ({ topic, icon, onClick, description }) => {
  const { t } = useLanguage();
  return (
    <button
      onClick={() => onClick(topic)}
      className="group relative flex flex-col items-start p-6 bg-white border border-slate-200 rounded-2xl hover:border-blue-500 transition-all duration-300 text-left w-full h-full shadow-sm hover:shadow-xl hover:shadow-blue-500/10 font-sans"
    >
      <div className="mb-4 p-3 bg-slate-50 rounded-xl group-hover:bg-blue-50 text-slate-400 group-hover:text-blue-600 transition-colors">
        {icon}
      </div>
      <h3 className="text-xl font-bold font-display text-slate-800 mb-2">{topic}</h3>
      <p className="text-sm text-slate-500 font-sans group-hover:text-slate-600 transition-colors">{description}</p>
      <div className="mt-auto pt-4 flex items-center text-blue-600 text-sm font-medium opacity-0 group-hover:opacity-100 transition-opacity transform translate-y-2 group-hover:translate-y-0 font-display">
        {t.topics.start} <span className="ml-2">→</span>
      </div>
    </button>
  );
};
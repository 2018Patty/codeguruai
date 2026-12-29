
export type Lang = 'th' | 'en';

export enum Topic {
  HTML = 'HTML',
  CSS = 'CSS',
  JAVASCRIPT = 'JavaScript',
  REACT = 'ReactJS'
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface Challenge {
  topic: Topic;
  title: string;
  description: string;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  initialCode: string; // Boilerplate or empty string
  requirements: string[];
  expectedOutput: string; // Description of the result
  expectedOutputImage?: string; // Base64 image string
  usage?: TokenUsage;
  initialCodeCaptured?: string; // Original code when history was created
}

export interface EvaluationResult {
  isCorrect: boolean;
  feedback: string; // Markdown formatted
  correctedCode: string;
  errorLines: number[]; // 1-based line numbers containing errors
  sources: Array<{
    uri: string;
    title: string;
  }>;
  usage?: TokenUsage;
}

export interface LoadingState {
  status: 'idle' | 'generating_question' | 'evaluating' | 'error';
  message?: string;
}

export interface ChatMessage {
  role: 'user' | 'model';
  text: string;
  timestamp: number;
  isError?: boolean; // A failed-request notice shown in the chat; never sent to the AI as history
}

// --- Auth & Data Types ---

export type UserRole = 'ADMIN' | 'MEMBER' | 'GUEST';

export interface User {
  uid: string;
  username: string;
  name: string;
  role: UserRole;
  stats: UserStats;
  createdAt: number;
}

export interface UserStats {
  totalSolved: number;
  totalViewed: number;
  history: QuizHistoryItem[];
}

export interface QuizHistoryItem {
  topic: Topic;
  title: string;
  description?: string;
  difficulty: string;
  isCorrect: boolean;
  attempts: number;
  timeSpent: number; // in seconds
  timestamp: number;
  usage?: TokenUsage;
  initialCode?: string;
  requirements?: string[];
  expectedOutput?: string;
  expectedOutputImage?: string;
  userCode?: string;
  correctedCode?: string;
  startedAt?: number; // When the exercise was opened (timestamp is overwritten on every submit)
  questionCode?: string; // Running exercise code shown to people, e.g. Q001
  draftCode?: string; // Editor contents saved when the learner closed an unfinished exercise
  lastActiveAt?: number; // Last time the learner closed or resumed this exercise
  resumeCount?: number; // How many times the learner came back to continue this exercise
}

// Stored separately from QuizHistoryItem (which only keeps the latest attempt)
// so every AI feedback message given per attempt is preserved, linked back
// to its quizHistory record via historyId.
export interface FeedbackRecord {
  historyId: string; // Links back to the quizHistory document (QUIZ_HISTORY_COLLECTION)
  uid: string;
  topic: Topic;
  title: string;
  difficulty: string;
  attemptNumber: number;
  userCode?: string; // The code the learner submitted for this attempt
  isCorrect: boolean;
  feedback: string; // Markdown formatted Socratic feedback from the AI
  correctedCode: string;
  errorLines: number[];
  sources: Array<{
    uri: string;
    title: string;
  }>;
  usage?: TokenUsage;
  timestamp: number;
}

// One question/answer exchange with the AI chatbot, linked to the quizHistory
// record of the exercise the learner was working on via historyId.
export interface ChatRecord {
  historyId: string;
  uid: string;
  topic: Topic;
  title: string;
  difficulty: string;
  messageNumber: number; // 1-based order of the question within this exercise
  question: string;
  answer: string;
  codeAtQuestion?: string; // Editor contents when the question was asked
  usage?: TokenUsage; // Gemini token usage for this answer
  questionTimestamp: number;
  answerTimestamp: number;
}

// Carried into QuizView when a learner continues an unfinished exercise
// so attempts, time and chat numbering continue from where they stopped.
export interface ResumeState {
  attempts: number;
  timeSpent: number; // seconds already spent before this session
  chats: ChatRecord[];
}

export interface SystemStats {
  totalGuests: number;
  totalViewed: number;
  totalSolved: number;
  totalGuestSolved: number;
}

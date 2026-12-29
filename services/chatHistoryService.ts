// Stores every question the learner asks the AI chatbot (components/ChatWidget.tsx)
// together with the AI's answer, linked to the quizHistory record of the exercise
// (services/dataService.ts) via historyId — the same key quizFeedback uses.

import { doc, setDoc, collection, getDocs, query, orderBy, where } from 'firebase/firestore';
import { db, cleanObject, handleFirestoreError, OperationType } from './dataService';
import { User, Challenge, ChatRecord, TokenUsage } from '../types';

const CHAT_HISTORY_COLLECTION = 'chatHistory';

export const saveChatExchange = async (
  user: User,
  historyId: string | null,
  challenge: Challenge,
  messageNumber: number,
  question: string,
  answer: string,
  questionTimestamp: number,
  answerTimestamp: number,
  codeAtQuestion?: string,
  usage?: TokenUsage
): Promise<string | null> => {
  // Guests have no historyId (their history isn't stored server-side).
  if (!historyId || user.role === 'GUEST') return null;

  try {
    const chatId = doc(collection(db, CHAT_HISTORY_COLLECTION)).id;
    const record: ChatRecord = {
      historyId,
      uid: user.uid,
      topic: challenge.topic,
      title: challenge.title,
      difficulty: challenge.difficulty,
      messageNumber,
      question,
      answer,
      codeAtQuestion,
      usage,
      questionTimestamp,
      answerTimestamp,
    };
    await setDoc(doc(db, CHAT_HISTORY_COLLECTION, chatId), cleanObject(record));
    return chatId;
  } catch (error) {
    console.error("Failed to save chat history:", error);
    return null;
  }
};

// For the Admin Dashboard export: every chat record, joinable to quizHistory via historyId.
export const getAllChatHistory = async (): Promise<ChatRecord[]> => {
  try {
    const snapshot = await getDocs(
      query(collection(db, CHAT_HISTORY_COLLECTION), orderBy('questionTimestamp', 'desc'))
    );
    return snapshot.docs.map(d => d.data() as ChatRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, CHAT_HISTORY_COLLECTION);
    return [];
  }
};

// A learner's own chat records (student dashboard). No orderBy, so no composite index is needed.
export const getChatByUid = async (uid: string): Promise<ChatRecord[]> => {
  try {
    const snapshot = await getDocs(query(collection(db, CHAT_HISTORY_COLLECTION), where('uid', '==', uid)));
    return snapshot.docs.map(d => d.data() as ChatRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, CHAT_HISTORY_COLLECTION);
    return [];
  }
};

// Chats of one exercise, oldest first — reloaded into the chat window when the learner continues it.
// Filters on uid too, because the rules only allow reading one's own records.
export const getChatByHistoryId = async (uid: string, historyId: string): Promise<ChatRecord[]> => {
  try {
    const snapshot = await getDocs(query(
      collection(db, CHAT_HISTORY_COLLECTION),
      where('uid', '==', uid),
      where('historyId', '==', historyId)
    ));
    return snapshot.docs
      .map(d => d.data() as ChatRecord)
      .sort((a, b) => a.questionTimestamp - b.questionTimestamp);
  } catch (error) {
    console.error("Failed to load chat history:", error);
    return [];
  }
};

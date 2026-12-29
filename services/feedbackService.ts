
// Stores the AI's feedback for every submission attempt in its own collection,
// linked back to the matching quizHistory record (services/dataService.ts) via historyId.
// quizHistory only ever keeps the latest attempt per challenge, so this is the
// only place the full per-attempt feedback trail is preserved.

import { doc, setDoc, collection, getDocs, query, where, orderBy } from 'firebase/firestore';
import { db, cleanObject, handleFirestoreError, OperationType } from './dataService';
import { User, Challenge, EvaluationResult, FeedbackRecord } from '../types';

const QUIZ_FEEDBACK_COLLECTION = 'quizFeedback';

export const saveFeedback = async (
  user: User,
  historyId: string | null,
  challenge: Challenge,
  evaluation: EvaluationResult,
  attemptNumber: number,
  userCode?: string,
  submittedAt?: number
): Promise<string | null> => {
  // Feedback is only persisted for members with a linked history record;
  // guests never get a historyId since their history isn't stored server-side.
  if (!historyId) return null;

  try {
    const feedbackId = doc(collection(db, QUIZ_FEEDBACK_COLLECTION)).id;
    const record: FeedbackRecord = {
      historyId,
      uid: user.uid,
      topic: challenge.topic,
      title: challenge.title,
      difficulty: challenge.difficulty,
      attemptNumber,
      userCode,
      isCorrect: evaluation.isCorrect,
      feedback: evaluation.feedback,
      correctedCode: evaluation.correctedCode,
      errorLines: evaluation.errorLines || [],
      sources: evaluation.sources || [],
      usage: evaluation.usage,
      timestamp: submittedAt ?? Date.now(),
    };
    await setDoc(doc(db, QUIZ_FEEDBACK_COLLECTION, feedbackId), cleanObject(record));
    return feedbackId;
  } catch (error) {
    console.error("Failed to save AI feedback:", error);
    return null;
  }
};

// For the Admin Dashboard export: every feedback record, joinable to quizHistory via historyId.
export const getAllFeedback = async (): Promise<FeedbackRecord[]> => {
  try {
    const feedbackSnapshot = await getDocs(
      query(collection(db, QUIZ_FEEDBACK_COLLECTION), orderBy('timestamp', 'desc'))
    );
    return feedbackSnapshot.docs.map(d => d.data() as FeedbackRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, QUIZ_FEEDBACK_COLLECTION);
    return [];
  }
};

// A learner's own feedback records (student dashboard). No orderBy, so no composite index is needed.
export const getFeedbackByUid = async (uid: string): Promise<FeedbackRecord[]> => {
  try {
    const snapshot = await getDocs(query(collection(db, QUIZ_FEEDBACK_COLLECTION), where('uid', '==', uid)));
    return snapshot.docs.map(d => d.data() as FeedbackRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, QUIZ_FEEDBACK_COLLECTION);
    return [];
  }
};

export const getFeedbackByHistoryId = async (historyId: string): Promise<FeedbackRecord[]> => {
  try {
    const feedbackQuery = query(
      collection(db, QUIZ_FEEDBACK_COLLECTION),
      where('historyId', '==', historyId)
    );
    const snapshot = await getDocs(feedbackQuery);
    return snapshot.docs
      .map(d => d.data() as FeedbackRecord)
      .sort((a, b) => a.attemptNumber - b.attemptNumber);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, QUIZ_FEEDBACK_COLLECTION);
    return [];
  }
};

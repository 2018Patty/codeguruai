
import { 
  doc, 
  getDoc, 
  setDoc, 
  updateDoc, 
  arrayUnion, 
  increment, 
  collection, 
  getDocs,
  query,
  where,
  orderBy,
  limit,
  getDocFromServer,
  deleteDoc,
  writeBatch,
  onSnapshot,
  runTransaction
} from 'firebase/firestore';
import { 
  createUserWithEmailAndPassword, 
  signInWithEmailAndPassword, 
  signOut, 
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInAnonymously,
  User as FirebaseUser
} from 'firebase/auth';
import { auth, db } from '../firebase';
export { auth, db, onSnapshot };
import { User, UserRole, UserStats, Topic, QuizHistoryItem, SystemStats, Challenge, TokenUsage } from '../types';

const USERS_COLLECTION = 'users';
const QUIZ_HISTORY_COLLECTION = 'quizHistory';
const SYSTEM_STATS_COLLECTION = 'systemStats';
const SYSTEM_STATS_DOC = 'global';
// Linked from services/feedbackService.ts via each record's `uid` field.
const QUIZ_FEEDBACK_COLLECTION = 'quizFeedback';
// Linked from services/chatHistoryService.ts via each record's `uid` field.
const CHAT_HISTORY_COLLECTION = 'chatHistory';
// Running exercise code (Q001, Q002, ...): counters/quizHistory holds the last number issued.
const COUNTERS_COLLECTION = 'counters';
const QUESTION_COUNTER_DOC = 'quizHistory';

export const formatQuestionCode = (n: number) => `Q${String(n).padStart(3, '0')}`;

// Creates a quizHistory document and gives it the next running code in one transaction,
// so two learners opening exercises at the same time never get the same code.
const createHistoryDoc = async (uid: string, historyItem: QuizHistoryItem): Promise<string> => {
  const historyRef = doc(collection(db, QUIZ_HISTORY_COLLECTION));
  const counterRef = doc(db, COUNTERS_COLLECTION, QUESTION_COUNTER_DOC);
  const questionCode = await runTransaction(db, async (tx) => {
    const counterSnap = await tx.get(counterRef);
    const next = (counterSnap.exists() ? counterSnap.data().next : 0) + 1;
    const code = formatQuestionCode(next);
    tx.set(counterRef, { next });
    tx.set(historyRef, cleanObject({ uid, ...historyItem, questionCode: code }));
    return code;
  });
  historyItem.questionCode = questionCode;
  return historyRef.id;
};

// Admin only: gives a running code to older quizHistory records created before codes existed,
// oldest first. Returns historyId -> code for the records it assigned.
export const assignMissingQuestionCodes = async (
  history: (QuizHistoryItem & { id: string })[]
): Promise<Record<string, string>> => {
  const startOf = (h: QuizHistoryItem) => h.startedAt ?? (h.timestamp - (h.timeSpent || 0) * 1000);
  const missing = history.filter(h => !h.questionCode).sort((a, b) => startOf(a) - startOf(b));
  const assigned: Record<string, string> = {};
  const counterRef = doc(db, COUNTERS_COLLECTION, QUESTION_COUNTER_DOC);
  for (const h of missing) {
    const historyRef = doc(db, QUIZ_HISTORY_COLLECTION, h.id);
    const code = await runTransaction(db, async (tx) => {
      const [historySnap, counterSnap] = await Promise.all([tx.get(historyRef), tx.get(counterRef)]);
      if (!historySnap.exists()) return null;
      const existing = historySnap.data().questionCode;
      if (existing) return existing as string; // assigned meanwhile by another admin
      const next = (counterSnap.exists() ? counterSnap.data().next : 0) + 1;
      const newCode = formatQuestionCode(next);
      tx.set(counterRef, { next });
      tx.update(historyRef, { questionCode: newCode });
      return newCode;
    });
    if (code) assigned[h.id] = code;
  }
  return assigned;
};

// Helper to clean object for Firestore (removes undefined, keeps null or specific values)
export function cleanObject(obj: any) {
  const newObj: any = {};
  Object.keys(obj).forEach(key => {
    if (obj[key] !== undefined) {
      newObj[key] = obj[key];
    }
  });
  return newObj;
}

// Helper to handle Firestore errors as requested
export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  }
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    },
    operationType,
    path
  }
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Test connection
async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if(error instanceof Error && error.message.includes('the client is offline')) {
      console.error("Please check your Firebase configuration. ");
    }
  }
}
testConnection();

// --- Service Methods ---

export const getUserProfile = async (uid: string): Promise<User | null> => {
  try {
    const userDoc = await getDoc(doc(db, USERS_COLLECTION, uid));
    if (userDoc.exists()) {
      const data = userDoc.data();
      // Fetch quiz history separately for better scalability if needed, 
      // but for now we'll fetch the last 50 items and sort in memory to avoid index requirements
      const historyQuery = query(
        collection(db, QUIZ_HISTORY_COLLECTION),
        where('uid', '==', uid),
        limit(50)
      );
      const historySnapshot = await getDocs(historyQuery);
      const history = historySnapshot.docs
        .map(doc => ({ ...doc.data(), id: doc.id } as QuizHistoryItem & { id: string }))
        .sort((a, b) => b.timestamp - a.timestamp);

      return {
        uid: data.uid,
        username: data.username,
        name: data.name,
        role: data.role as UserRole,
        stats: {
          totalSolved: data.totalSolved || 0,
          totalViewed: data.totalViewed || 0,
          history: history
        },
        createdAt: data.createdAt
      };
    }
    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${USERS_COLLECTION}/${uid}`);
    return null;
  }
};

export const registerUser = async (name: string, email: string, password: string): Promise<User> => {
  try {
    const userCredential = await createUserWithEmailAndPassword(auth, email, password);
    const firebaseUser = userCredential.user;

    const newUser: User = {
      uid: firebaseUser.uid,
      username: email.split('@')[0], // Default username from email
      name,
      role: 'MEMBER',
      stats: { totalSolved: 0, totalViewed: 0, history: [] },
      createdAt: Date.now()
    };

    await setDoc(doc(db, USERS_COLLECTION, firebaseUser.uid), {
      uid: newUser.uid,
      username: newUser.username,
      name: newUser.name,
      role: newUser.role,
      totalSolved: 0,
      totalViewed: 0,
      totalScore: 0,
      createdAt: newUser.createdAt
    });

    return newUser;
  } catch (error) {
    throw error; // Let the UI handle Auth errors
  }
};

export const loginUser = async (email: string, password: string): Promise<User | null> => {
  try {
    const userCredential = await signInWithEmailAndPassword(auth, email, password);
    return await getUserProfile(userCredential.user.uid);
  } catch (error) {
    throw error;
  }
};

export const getAllUsers = async (): Promise<User[]> => {
  try {
    const usersSnapshot = await getDocs(collection(db, USERS_COLLECTION));
    return usersSnapshot.docs.map(doc => {
      const data = doc.data();
      return {
        uid: data.uid,
        username: data.username,
        name: data.name,
        role: data.role as UserRole,
        stats: {
          totalSolved: data.totalSolved || 0,
          totalViewed: data.totalViewed || 0,
          history: [] 
        },
        createdAt: data.createdAt
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, USERS_COLLECTION);
    return [];
  }
};

export const getUserHistory = async (uid: string): Promise<QuizHistoryItem[]> => {
  try {
    const historyQuery = query(
      collection(db, QUIZ_HISTORY_COLLECTION),
      where('uid', '==', uid),
      limit(50)
    );
    const historySnapshot = await getDocs(historyQuery);
    return historySnapshot.docs
      .map(doc => doc.data() as QuizHistoryItem)
      .sort((a, b) => b.timestamp - a.timestamp);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, QUIZ_HISTORY_COLLECTION);
    return [];
  }
};

export const getAllHistory = async (): Promise<(QuizHistoryItem & { uid: string; id: string })[]> => {
  try {
    const historySnapshot = await getDocs(query(collection(db, QUIZ_HISTORY_COLLECTION), orderBy('timestamp', 'desc')));
    return historySnapshot.docs.map(doc => ({
      ...doc.data() as QuizHistoryItem,
      uid: doc.data().uid,
      id: doc.id // historyId, used to link with quizFeedback records (services/feedbackService.ts)
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, QUIZ_HISTORY_COLLECTION);
    return [];
  }
};

// Every exercise of one learner with its document ID (for the student dashboard; no limit).
export const getMyHistory = async (uid: string): Promise<(QuizHistoryItem & { id: string })[]> => {
  try {
    const snapshot = await getDocs(query(collection(db, QUIZ_HISTORY_COLLECTION), where('uid', '==', uid)));
    return snapshot.docs
      .map(d => ({ ...(d.data() as QuizHistoryItem), id: d.id }))
      .sort((a, b) => (b.lastActiveAt ?? b.timestamp) - (a.lastActiveAt ?? a.timestamp));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, QUIZ_HISTORY_COLLECTION);
    return [];
  }
};

// Called when the learner closes an unfinished exercise: keeps the editor contents
// and the time spent so far so the exercise can be continued later.
export const saveQuizProgress = async (historyId: string, draftCode: string, timeSpent: number) => {
  try {
    await updateDoc(doc(db, QUIZ_HISTORY_COLLECTION, historyId), {
      draftCode,
      timeSpent,
      lastActiveAt: Date.now()
    });
  } catch (error) {
    console.error("Failed to save quiz progress:", error);
  }
};

export const markQuizResumed = async (historyId: string) => {
  try {
    await updateDoc(doc(db, QUIZ_HISTORY_COLLECTION, historyId), {
      resumeCount: increment(1),
      lastActiveAt: Date.now()
    });
  } catch (error) {
    console.error("Failed to mark quiz resumed:", error);
  }
};

export const deleteUser = async (uid: string): Promise<void> => {
  console.log("Starting deleteUser for UID:", uid);
  try {
    const batch = writeBatch(db);
    
    // 1. Delete user document
    const userDocRef = doc(db, USERS_COLLECTION, uid);
    console.log("Adding user doc delete to batch:", userDocRef.path);
    batch.delete(userDocRef);
    
    // 2. Delete user history (up to 499 items in one batch to stay under 500 limit)
    const historyQuery = query(
      collection(db, QUIZ_HISTORY_COLLECTION),
      where('uid', '==', uid),
      limit(499)
    );
    console.log("Fetching history items for UID:", uid);
    const historySnapshot = await getDocs(historyQuery);
    console.log("Found history items to delete:", historySnapshot.size);
    
    historySnapshot.docs.forEach(d => {
      console.log("Adding history doc delete to batch:", d.ref.path);
      batch.delete(d.ref);
    });

    console.log("Committing batch...");
    await batch.commit();
    console.log("Batch committed successfully");

    // 3. Delete AI feedback records linked to this user (services/feedbackService.ts),
    // in a separate batch to stay under the 500-write limit.
    // 4. Delete AI chatbot records (services/chatHistoryService.ts) the same way.
    for (const linkedCollection of [QUIZ_FEEDBACK_COLLECTION, CHAT_HISTORY_COLLECTION]) {
      const linkedQuery = query(
        collection(db, linkedCollection),
        where('uid', '==', uid),
        limit(499)
      );
      const linkedSnapshot = await getDocs(linkedQuery);
      if (!linkedSnapshot.empty) {
        const linkedBatch = writeBatch(db);
        linkedSnapshot.docs.forEach(d => linkedBatch.delete(d.ref));
        await linkedBatch.commit();
        console.log(`Deleted linked ${linkedCollection} records:`, linkedSnapshot.size);
      }
    }
  } catch (error: any) {
    console.error("Error in deleteUser service:", error);
    handleFirestoreError(error, OperationType.DELETE, `${USERS_COLLECTION}/${uid}`);
  }
};

export const getSystemStats = async (): Promise<SystemStats> => {
  try {
    const statsDoc = await getDoc(doc(db, SYSTEM_STATS_COLLECTION, SYSTEM_STATS_DOC));
    if (statsDoc.exists()) {
      const data = statsDoc.data();
      return {
        totalGuests: data.totalGuests || 0,
        totalViewed: data.totalViewed || 0,
        totalSolved: data.totalSolved || 0,
        totalGuestSolved: data.totalGuestSolved || 0
      };
    }
    return { totalGuests: 0, totalViewed: 0, totalSolved: 0, totalGuestSolved: 0 };
  } catch (error) {
    return { totalGuests: 0, totalViewed: 0, totalSolved: 0, totalGuestSolved: 0 };
  }
};

export const createHistoryRecord = async (user: User, challenge: Challenge): Promise<string | null> => {
  if (user.role !== 'MEMBER' && user.role !== 'ADMIN') return null;
  try {
    const historyItem: QuizHistoryItem = {
      topic: challenge.topic,
      title: challenge.title,
      description: challenge.description,
      difficulty: challenge.difficulty,
      isCorrect: false,
      attempts: 0,
      timeSpent: 0,
      timestamp: Date.now(),
      startedAt: Date.now(),
      usage: challenge.usage || null as any,
      initialCode: challenge.initialCode,
      requirements: challenge.requirements,
      expectedOutput: challenge.expectedOutput,
    };
    const historyId = await createHistoryDoc(user.uid, historyItem);
    if (!user.stats.history) user.stats.history = [];
    user.stats.history.unshift(historyItem);
    return historyId;
  } catch (error) {
    console.error("Failed to create history record:", error);
  }
  return null;
};

export const trackAttempt = async (user: User, challenge: Challenge): Promise<string | null> => {
  try {
    // 1. Increment system total viewed
    await setDoc(doc(db, SYSTEM_STATS_COLLECTION, SYSTEM_STATS_DOC), {
      totalViewed: increment(1)
    }, { merge: true });

    // 2. If member, increment user total viewed and create history record
    if (user.role === 'MEMBER' || user.role === 'ADMIN') {
      await updateDoc(doc(db, USERS_COLLECTION, user.uid), {
        totalViewed: increment(1)
      });
      user.stats.totalViewed += 1;

      // Create initial history record
      const historyItem: QuizHistoryItem = {
        topic: challenge.topic,
        title: challenge.title,
        description: challenge.description,
        difficulty: challenge.difficulty,
        isCorrect: false,
        attempts: 0,
        timeSpent: 0,
        timestamp: Date.now(),
        startedAt: Date.now(),
        usage: challenge.usage || null as any,
        initialCode: challenge.initialCode,
        requirements: challenge.requirements,
        expectedOutput: challenge.expectedOutput,
        // expectedOutputImage is omitted to stay under 1MB Firestore limit
      };

      const historyId = await createHistoryDoc(user.uid, historyItem);

      // Update local user object
      if (!user.stats.history) user.stats.history = [];
      user.stats.history.unshift(historyItem);
      
      return historyId;
    }
  } catch (error) {
    console.error("Failed to track attempt:", error);
  }
  return null;
};

export const trackGuestVisit = async () => {
  try {
    await setDoc(doc(db, SYSTEM_STATS_COLLECTION, SYSTEM_STATS_DOC), {
      totalGuests: increment(1)
    }, { merge: true });
  } catch (error) {
    console.error("Failed to track guest visit:", error);
  }
};

export const logoutUser = async () => {
  await signOut(auth);
};

export const resetPassword = async (email: string) => {
  try {
    await sendPasswordResetEmail(auth, email);
  } catch (error) {
    throw error;
  }
};

// Guests sign in anonymously so they can call the AI Cloud Functions (which require
// a signed-in user). They still have no profile or stored history.
export const loginAsGuest = async (): Promise<User> => {
  const credential = await signInAnonymously(auth);
  return {
    uid: credential.user.uid,
    username: 'guest',
    name: 'ผู้เยี่ยมชม (Guest)',
    role: 'GUEST',
    stats: { totalSolved: 0, totalViewed: 0, history: [] },
    createdAt: Date.now()
  };
};

export const updateQuizResult = async (user: User, historyId: string | null, topic: Topic, title: string, description: string, difficulty: string, isCorrect: boolean, attempts: number, timeSpent: number, usage?: TokenUsage, challengeDetails?: Partial<Challenge>, userCode?: string, correctedCode?: string) => {
  const historyItem: QuizHistoryItem = {
    topic,
    title,
    description,
    difficulty,
    isCorrect,
    attempts,
    timeSpent,
    timestamp: Date.now(),
    usage: usage || null as any,
    initialCode: challengeDetails?.initialCode,
    requirements: challengeDetails?.requirements,
    expectedOutput: challengeDetails?.expectedOutput,
    // expectedOutputImage is omitted to stay under 1MB Firestore limit
    userCode,
    correctedCode,
  };

  // Update local user object immediately for both Guest and Member
  if (!user.stats.history) user.stats.history = [];
  
  // Find and update or add new
  const existingIdx = user.stats.history.findIndex(h => h.title === title && h.topic === topic && h.difficulty === difficulty);
  let wasAlreadySolved = false;
  
  if (existingIdx !== -1) {
    wasAlreadySolved = user.stats.history[existingIdx].isCorrect;
    user.stats.history[existingIdx] = historyItem;
  } else {
    user.stats.history.unshift(historyItem);
  }

  if (user.role === 'GUEST' || !historyId) {
    if (isCorrect && !wasAlreadySolved) {
      user.stats.totalSolved += 1;
    }
    return;
  }

  try {
    // 1. Update quizHistory record
    await updateDoc(doc(db, QUIZ_HISTORY_COLLECTION, historyId), cleanObject({
      ...historyItem
    }));

    // 2. Update user stats
    const updateData: any = {};
    if (isCorrect && !wasAlreadySolved) {
      updateData.totalSolved = increment(1);
      user.stats.totalSolved += 1; // Update local state immediately
    }

    if (Object.keys(updateData).length > 0) {
      await updateDoc(doc(db, USERS_COLLECTION, user.uid), updateData);
    }

    // 3. Update system total solved
    if (isCorrect && !wasAlreadySolved) {
      await setDoc(doc(db, SYSTEM_STATS_COLLECTION, SYSTEM_STATS_DOC), {
        totalSolved: increment(1)
      }, { merge: true });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, QUIZ_HISTORY_COLLECTION);
  }
};

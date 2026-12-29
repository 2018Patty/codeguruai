// Gemini is called only from Cloud Functions (functions/src/index.ts), which hold the API key
// in Secret Manager. This file is a thin client for those callable functions; the exported
// signatures are unchanged so components did not need to change.

import { getFunctions, httpsCallable, FunctionsError } from "firebase/functions";
import { app } from "../firebase";
import { Topic, Challenge, EvaluationResult, ChatMessage, Lang, TokenUsage } from "../types";
import { formatCode } from "./formatCode";

// Must match the region in functions/src/index.ts
const functions = getFunctions(app, 'asia-southeast1');

// Challenge generation also renders an image, so allow longer than the 70s default
const generateChallengeFn = httpsCallable<
  { topic: Topic; difficulty: string; lang: Lang },
  Omit<Challenge, 'topic'> & { topic: Topic }
>(functions, 'generateChallenge', { timeout: 130_000 });

const evaluateSubmissionFn = httpsCallable<
  { challenge: Pick<Challenge, 'topic' | 'title' | 'description' | 'requirements'>; userCode: string; lang: Lang },
  EvaluationResult
>(functions, 'evaluateSubmission', { timeout: 130_000 });

const chatFn = httpsCallable<
  { history: Pick<ChatMessage, 'role' | 'text'>[]; message: string; challenge: Pick<Challenge, 'topic' | 'title' | 'description' | 'requirements'>; currentCode: string; lang: Lang },
  { text: string; usage?: TokenUsage }
>(functions, 'chat', { timeout: 70_000 });

const generateSpeechFn = httpsCallable<{ text: string }, { audio: string }>(
  functions, 'generateSpeech', { timeout: 70_000 }
);

// Why an AI call failed, so the UI can show a message that names the real cause.
// The functions put the reason in HttpsError details (aiFailure in functions/src/index.ts).
export type AiErrorKind = 'credits' | 'rateLimit' | 'key' | 'busy' | 'auth' | 'timeout' | 'network' | 'unknown';

export const aiErrorKind = (error: unknown): AiErrorKind => {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 'network';
  const e = error as FunctionsError | undefined;
  const reason = (e?.details as { reason?: string } | undefined)?.reason;
  if (reason === 'credits' || reason === 'rateLimit' || reason === 'key' || reason === 'busy') return reason;
  switch (e?.code) {
    case 'functions/resource-exhausted': return 'rateLimit';
    case 'functions/unauthenticated': return 'auth';
    case 'functions/deadline-exceeded': return 'timeout';
    case 'functions/unavailable': return 'busy';
    default: return 'unknown';
  }
};

// The message to show for a failed AI call; `fallback` covers errors with no known cause.
export const aiErrorMessage = (error: unknown, messages: Record<Exclude<AiErrorKind, 'unknown'>, string>, fallback: string) => {
  const kind = aiErrorKind(error);
  return kind === 'unknown' ? fallback : messages[kind];
};

// Only the fields the prompts need are sent (not the expected-output image)
const challengeContext = (c: Challenge) => ({
  topic: c.topic,
  title: c.title,
  description: c.description,
  requirements: c.requirements,
});

export const generateChallenge = async (topic: Topic, difficulty: string, lang: Lang = 'th'): Promise<Challenge> => {
  try {
    const { data } = await generateChallengeFn({ topic, difficulty, lang });
    if (data.initialCode) {
      data.initialCode = await formatCode(data.initialCode, topic);
    }
    return data;
  } catch (error) {
    console.error("Error generating challenge:", error);
    throw error;
  }
};

export const evaluateSubmission = async (challenge: Challenge, userCode: string, lang: Lang = 'th'): Promise<EvaluationResult> => {
  try {
    const { data } = await evaluateSubmissionFn({ challenge: challengeContext(challenge), userCode, lang });
    return data;
  } catch (error) {
    console.error("Error evaluating submission:", error);
    throw error;
  }
};

export const generateSpeech = async (text: string): Promise<string> => {
  try {
    const { data } = await generateSpeechFn({ text });
    return data.audio;
  } catch (error) {
    console.error("TTS Error:", error);
    throw error;
  }
};

export const getChatResponse = async (
  history: ChatMessage[],
  newMessage: string,
  context: { challenge: Challenge; currentCode: string },
  lang: Lang = 'th'
): Promise<{ text: string; usage?: TokenUsage }> => {
  try {
    const { data } = await chatFn({
      history: history.map(m => ({ role: m.role, text: m.text })),
      message: newMessage,
      challenge: challengeContext(context.challenge),
      currentCode: context.currentCode,
      lang
    });
    return data;
  } catch (error) {
    console.error("Chat Error:", error);
    throw error; // ChatWidget shows a message for aiErrorKind(error) and doesn't save it as an answer
  }
};

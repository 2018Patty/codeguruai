// Server-side Gemini calls for CodeGuru AI.
//
// The Gemini API key lives only in Secret Manager (GEMINI_API_KEY) and never reaches the
// browser. The web app calls these functions through Firebase callable functions
// (services/gemini.ts); every call must come from a signed-in Firebase user — members
// with email/password, guests with anonymous sign-in. Prompts are built here, so callers
// can only use the app's own tutoring tasks, not send arbitrary prompts to Gemini.

import { onCall, HttpsError, CallableRequest } from 'firebase-functions/v2/https';
import { setGlobalOptions } from 'firebase-functions/v2';
import { defineSecret } from 'firebase-functions/params';
import * as logger from 'firebase-functions/logger';
import { GoogleGenAI, Type, Schema } from '@google/genai';

const GEMINI_API_KEY = defineSecret('GEMINI_API_KEY');

// Singapore: the closest region to users in Thailand
setGlobalOptions({ region: 'asia-southeast1', maxInstances: 10 });

type Lang = 'th' | 'en';
type TokenUsage = { promptTokens: number; completionTokens: number; totalTokens: number };

const TOPICS = ['HTML', 'CSS', 'JavaScript', 'ReactJS'];
const DIFFICULTIES = ['Beginner', 'Intermediate', 'Advanced'];

// Input size limits keep a single call from running up a large bill
const MAX_CODE_CHARS = 20000;
const MAX_TEXT_CHARS = 4000;
const MAX_CHAT_HISTORY = 40;
const MAX_SPEECH_CHARS = 5000;

let client: GoogleGenAI | null = null;
const ai = () => (client ??= new GoogleGenAI({ apiKey: GEMINI_API_KEY.value() }));

// --- Input checks ---------------------------------------------------------------

// Turns a Gemini API failure into an HttpsError whose `details.reason` tells the web app
// what went wrong (services/gemini.ts → aiErrorKind), instead of a generic "internal".
function aiFailure(error: unknown, message: string): HttpsError {
  const status = (error as { status?: number })?.status;
  if (status === 402) return new HttpsError('resource-exhausted', 'AI credits are depleted.', { reason: 'credits' });
  if (status === 429) return new HttpsError('resource-exhausted', 'AI rate limit reached.', { reason: 'rateLimit' });
  const text = String((error as Error)?.message ?? '');
  if (status === 401 || status === 403 || (status === 400 && /API key/i.test(text))) {
    return new HttpsError('failed-precondition', 'AI API key is invalid or not permitted.', { reason: 'key' });
  }
  if (status === 500 || status === 503 || status === 504) {
    return new HttpsError('unavailable', 'AI service is busy.', { reason: 'busy' });
  }
  return new HttpsError('internal', message, { reason: 'unknown' });
}

function requireAuth(request: CallableRequest<unknown>) {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in before using the AI tutor.');
  }
}

function str(value: unknown, field: string, max: number, allowEmpty = true): string {
  if (typeof value !== 'string') throw new HttpsError('invalid-argument', `${field} must be a string.`);
  if (!allowEmpty && !value.trim()) throw new HttpsError('invalid-argument', `${field} is required.`);
  if (value.length > max) throw new HttpsError('invalid-argument', `${field} is too long (max ${max} characters).`);
  return value;
}

function oneOf(value: unknown, field: string, allowed: string[]): string {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new HttpsError('invalid-argument', `${field} must be one of: ${allowed.join(', ')}.`);
  }
  return value;
}

const langOf = (value: unknown): Lang => (value === 'en' ? 'en' : 'th');

interface ChallengeContext {
  topic: string;
  title: string;
  description: string;
  requirements: string[];
}

function challengeContext(value: unknown): ChallengeContext {
  const c = (value || {}) as Record<string, unknown>;
  const requirements = Array.isArray(c.requirements) ? c.requirements : [];
  if (requirements.length > 30) throw new HttpsError('invalid-argument', 'Too many requirements.');
  return {
    topic: oneOf(c.topic, 'challenge.topic', TOPICS),
    title: str(c.title, 'challenge.title', 500),
    description: str(c.description ?? '', 'challenge.description', MAX_TEXT_CHARS),
    requirements: requirements.map((r, i) => str(r, `challenge.requirements[${i}]`, 1000)),
  };
}

function usageOf(response: { usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number } }): TokenUsage | undefined {
  return response.usageMetadata ? {
    promptTokens: response.usageMetadata.promptTokenCount || 0,
    completionTokens: response.usageMetadata.candidatesTokenCount || 0,
    totalTokens: response.usageMetadata.totalTokenCount || 0
  } : undefined;
}

// --- generateChallenge ------------------------------------------------------------

const challengeSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING, description: "ชื่อโจทย์ที่น่าสนใจ (ภาษาไทย)" },
    description: { type: Type.STRING, description: "คำอธิบายสิ่งที่ผู้ใช้ต้องทำอย่างชัดเจน (ภาษาไทย)" },
    difficulty: { type: Type.STRING, enum: ["Beginner", "Intermediate", "Advanced"] },
    initialCode: { type: Type.STRING, description: "Starting boilerplate code. If none is needed, return an empty string." },
    requirements: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: "รายการความต้องการของโจทย์ที่ต้องทำให้สำเร็จ (ภาษาไทย)"
    },
    expectedOutput: { type: Type.STRING, description: "คำอธิบายผลลัพธ์ที่คาดหวังเมื่อทำเสร็จ (เช่น หน้าตา UI หรือค่า console log) (ภาษาไทย)" }
  },
  required: ["title", "description", "difficulty", "initialCode", "requirements", "expectedOutput"]
};

// Must stay in sync with beginnerDesc/intermediateDesc/advancedDesc in LanguageContext.tsx,
// which is what the difficulty picker UI shows the user.
const difficultyDescriptions: Record<Lang, Record<string, string>> = {
  th: {
    Beginner: 'โจทย์พื้นฐาน เน้นความเข้าใจไวยากรณ์',
    Intermediate: 'โจทย์ประยุกต์ การแก้ปัญหาทั่วไป',
    Advanced: 'โจทย์ซับซ้อน อัลกอริทึม และ Performance',
  },
  en: {
    Beginner: 'Basic challenges focusing on syntax understanding',
    Intermediate: 'Applied challenges and common problem solving',
    Advanced: 'Complex challenges, algorithms, and performance',
  },
};

// Returns the challenge with unformatted initialCode; the browser formats it with Prettier.
export const generateChallenge = onCall(
  { secrets: [GEMINI_API_KEY], timeoutSeconds: 120, memory: '512MiB' },
  async (request) => {
    requireAuth(request);
    const data = (request.data || {}) as Record<string, unknown>;
    const topic = oneOf(data.topic, 'topic', TOPICS);
    const difficulty = oneOf(data.difficulty, 'difficulty', DIFFICULTIES);
    const lang = langOf(data.lang);

    const langInstruction = lang === 'th'
      ? 'Respond strictly in Thai language for the title, description, requirements, and expected output.'
      : 'Respond strictly in English for the title, description, requirements, and expected output.';

    try {
      // 1. Generate Text Challenge
      const response = await ai().models.generateContent({
        model: 'gemini-2.5-flash',
        contents: `Create a random practical web development coding challenge for the topic: ${topic}.
      Difficulty Level: ${difficulty} (${difficultyDescriptions[lang][difficulty]}).
      Keep the challenge's complexity strictly within the scope described above for this difficulty level.
      ${langInstruction}
      Make it suitable for a practice session.
      Ensure the description is clear and the initial code provides a good starting point.`,
        config: {
          responseMimeType: "application/json",
          responseSchema: challengeSchema,
          temperature: 0.9,
        }
      });

      const text = response.text;
      if (!text) throw new Error("No response from AI");
      const challenge = JSON.parse(text);

      // 2. Generate Expected Output Image (optional: continue without it on failure)
      let expectedOutputImage: string | undefined;
      try {
        const imageResponse = await ai().models.generateContent({
          model: 'gemini-2.5-flash-image',
          contents: `Generate a clean, minimalist, high-quality UI screenshot or mockup showing the expected result for this web development challenge.

        Context (Thai):
        Topic: ${topic}
        Title: ${challenge.title}
        Description: ${challenge.description}
        Requirements: ${(challenge.requirements || []).join(', ')}
        Expected Output Description: ${challenge.expectedOutput}

        IMPORTANT INSTRUCTIONS:
        1. The image must show a rendered User Interface (UI).
        2. ALL TEXT inside the image MUST BE IN ENGLISH.
        3. Translate the Thai context provided above into appropriate English labels, headings, and content for the UI.
        4. Ensure all English text is SPELLED CORRECTLY and is legible.
        5. Style: Professional, educational, flat design, white background.`,
        });

        for (const candidate of imageResponse.candidates || []) {
          for (const part of candidate.content?.parts || []) {
            if (part.inlineData && part.inlineData.data) {
              expectedOutputImage = `data:${part.inlineData.mimeType};base64,${part.inlineData.data}`;
              break;
            }
          }
          if (expectedOutputImage) break;
        }
      } catch (imgError) {
        logger.warn("Failed to generate image", imgError);
      }

      return { topic, ...challenge, expectedOutputImage, usage: usageOf(response) };
    } catch (error) {
      logger.error("Error generating challenge", error);
      throw aiFailure(error, 'Failed to generate challenge.');
    }
  }
);

// --- evaluateSubmission -----------------------------------------------------------

export const evaluateSubmission = onCall(
  { secrets: [GEMINI_API_KEY], timeoutSeconds: 120 },
  async (request) => {
    requireAuth(request);
    const data = (request.data || {}) as Record<string, unknown>;
    const challenge = challengeContext(data.challenge);
    const userCode = str(data.userCode, 'userCode', MAX_CODE_CHARS, false);
    const feedbackLang = langOf(data.lang) === 'th' ? 'Thai' : 'English';

    const prompt = `
      You are a Socratic coding tutor who helps students discover solutions through guided questioning rather than direct answers. You speak ${feedbackLang} perfectly.

      Topic: ${challenge.topic}
      Challenge Title: ${challenge.title}
      Challenge Description: ${challenge.description}
      Requirements: ${JSON.stringify(challenge.requirements)}

      User's Submitted Code:
      \`\`\`
      ${userCode}
      \`\`\`

      Your Role — Socratic Method:
      - NEVER directly state what is wrong or provide the fix outright.
      - Guide the student to discover the issue by asking probing questions.
      - Encourage reflection: "What do you think this line does?", "What value would you expect here?", "Can you trace through what happens when...?"

      Task:
      1. Silently analyze the code against all requirements.
      2. Determine if it is functionally correct.
      3. If incorrect:
         - Ask 2-3 focused Socratic questions that guide the student toward the specific error(s).
         - Do NOT reveal the fix. Instead of "you forgot to call X", ask "What happens if X is never called?"
         - Point to the problematic area as something to "look more carefully at".
         - Provide a minimal scaffolded hint in "correctedCode" — use pseudocode or fill-in-the-blank style (e.g., "// Consider: _____(value)") rather than the complete solution.
      4. If correct:
         - Affirm success and deepen thinking: "Can you think of an edge case where this might fail?" or "How might you refactor this for readability?"
         - Return the user's code unchanged in "correctedCode".
      5. Identify lines to focus attention on (if any).
      6. Use Google Search to find 1-2 relevant official documentation links (e.g., MDN, React Docs) for the concepts involved.

      Output Format:
      Return a markdown code block labeled "json" containing a JSON object with the following structure, followed by any other text or citations if needed:

      \`\`\`json
      {
        "isCorrect": boolean,
        "feedback": "2-3 Socratic guiding questions in ${feedbackLang} that lead the student to discover the issue — do NOT reveal the answer directly (markdown supported)",
        "correctedCode": "A minimal scaffolded hint using pseudocode or blanks (e.g., '// Try: _____(value)'), NOT the full solution. If correct, return the user's original code unchanged.",
        "errorLines": [1, 2, 5]
      }
      \`\`\`
    `;

    try {
      const response = await ai().models.generateContent({
        model: 'gemini-2.5-flash',
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
          temperature: 0.2,
        }
      });

      const text = response.text || "";
      const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];

      // Unique documentation links from Google Search grounding
      const uniqueSources = new Map<string, { uri: string; title: string }>();
      for (const chunk of groundingChunks) {
        if (chunk.web?.uri && chunk.web?.title) {
          uniqueSources.set(chunk.web.uri, { uri: chunk.web.uri, title: chunk.web.title });
        }
      }

      // Parse the embedded JSON
      let parsed: Record<string, unknown> = {};
      const jsonMatch = text.match(/```json\n([\s\S]*?)\n```/) || text.match(/```\n([\s\S]*?)\n```/);
      if (jsonMatch && jsonMatch[1]) {
        try {
          parsed = JSON.parse(jsonMatch[1]);
        } catch (e) {
          logger.warn("Failed to parse embedded JSON", e);
        }
      }

      // Fallback logic if JSON parsing fails or model doesn't follow instructions perfectly
      const lower = text.toLowerCase();
      const isCorrect = typeof parsed.isCorrect === 'boolean' ? parsed.isCorrect : (
        lower.includes("ถูกต้อง") ||
        lower.includes("ยอดเยี่ยม") ||
        (lower.includes("correct") && !lower.includes("incorrect"))
      );

      // If feedback is not in JSON, use the full text (stripping the code block to avoid dupes)
      const feedback = typeof parsed.feedback === 'string' && parsed.feedback
        ? parsed.feedback
        : text.replace(/```json[\s\S]*?```/g, "").trim();
      const correctedCode = typeof parsed.correctedCode === 'string' ? parsed.correctedCode : userCode;
      const errorLines = Array.isArray(parsed.errorLines)
        ? parsed.errorLines.filter((n): n is number => typeof n === 'number')
        : [];

      return {
        isCorrect,
        feedback,
        correctedCode: correctedCode.trim(),
        errorLines,
        sources: Array.from(uniqueSources.values()).slice(0, 3),
        usage: usageOf(response)
      };
    } catch (error) {
      logger.error("Error evaluating submission", error);
      throw aiFailure(error, 'Failed to evaluate submission.');
    }
  }
);

// --- chat -------------------------------------------------------------------------

export const chat = onCall(
  { secrets: [GEMINI_API_KEY], timeoutSeconds: 60 },
  async (request) => {
    requireAuth(request);
    const data = (request.data || {}) as Record<string, unknown>;
    const challenge = challengeContext(data.challenge);
    const currentCode = str(data.currentCode ?? '', 'currentCode', MAX_CODE_CHARS);
    const message = str(data.message, 'message', MAX_TEXT_CHARS, false);
    const chatLang = langOf(data.lang) === 'th' ? 'THAI' : 'ENGLISH';

    // Keep only the most recent turns, each capped, so long conversations stay bounded
    const rawHistory = Array.isArray(data.history) ? data.history : [];
    const history = rawHistory.slice(-MAX_CHAT_HISTORY).map((m, i) => {
      const msg = (m || {}) as Record<string, unknown>;
      return {
        role: oneOf(msg.role, `history[${i}].role`, ['user', 'model']),
        parts: [{ text: str(msg.text, `history[${i}].text`, MAX_CODE_CHARS) }]
      };
    });

    try {
      const session = ai().chats.create({
        model: 'gemini-2.5-flash',
        config: {
          systemInstruction: `You are an expert AI Coding Tutor assisting a student with a web development challenge.

        Current Challenge Context:
        Topic: ${challenge.topic}
        Title: ${challenge.title}
        Description: ${challenge.description}
        Requirements: ${challenge.requirements.join(', ')}

        Current Code in Editor:
        \`\`\`${challenge.topic}
        ${currentCode}
        \`\`\`

        Instructions:
        1. Answer the student's questions regarding the code or the challenge in ${chatLang}.
        2. If the student sends code snippets in the chat, analyze them for correctness.
           - If they ask "is this correct?", verify logic and syntax.
           - If incorrect, explain the error and provide the correct command or code snippet.
           - If correct, confirm it and maybe suggest best practices.
        3. If they ask for help, guide them towards the solution rather than just giving the answer immediately.
        4. Explain concepts clearly.
        5. Reference lines in their specific code if relevant.
        6. Keep responses concise and helpful.
        `,
        },
        history
      });

      const result = await session.sendMessage({ message });
      return { text: result.text || "ขออภัย ไม่สามารถตอบกลับได้ในขณะนี้", usage: usageOf(result) };
    } catch (error) {
      logger.error("Chat error", error);
      throw aiFailure(error, 'Failed to get chat response.');
    }
  }
);

// --- generateSpeech ---------------------------------------------------------------

export const generateSpeech = onCall(
  { secrets: [GEMINI_API_KEY], timeoutSeconds: 60 },
  async (request) => {
    requireAuth(request);
    const data = (request.data || {}) as Record<string, unknown>;
    // Basic markdown stripping for better speech
    const cleanText = str(data.text, 'text', MAX_SPEECH_CHARS, false).replace(/[#*`_\[\]]/g, '');

    try {
      const response = await ai().models.generateContent({
        model: "gemini-2.5-flash-preview-tts",
        contents: [{ parts: [{ text: cleanText }] }],
        config: {
          responseModalities: ["AUDIO"] as any,
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
          },
        },
      });
      return { audio: response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data || "" };
    } catch (error) {
      logger.error("TTS error", error);
      throw aiFailure(error, 'Failed to generate speech.');
    }
  }
);

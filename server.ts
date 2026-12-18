import express from "express";
import compression from "compression";
import path from "path";
import { createServer as createViteServer } from "vite";
import nodemailer from "nodemailer";
import dotenv from "dotenv";
import fs from "fs";
import { initializeApp } from "firebase/app";
import { getFirestore, doc, getDoc, deleteDoc, collection, query, where, getDocs, limit } from "firebase/firestore";
import { GoogleGenAI } from "@google/genai";
import mammoth from "mammoth";

dotenv.config();

// Initialize Firebase for server-side use
let db: any = null;
try {
  const configPath = path.join(process.cwd(), "firebase-applet-config.json");
  if (fs.existsSync(configPath)) {
    const firebaseConfig = JSON.parse(fs.readFileSync(configPath, "utf8"));
    const app = initializeApp(firebaseConfig);
    db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
    console.log("Firebase initialized in server.ts");
  }
} catch (error) {
  console.error("Failed to initialize Firebase in server.ts:", error);
}

interface CachedSmtpConfig {
  host?: string;
  port: number;
  user?: string;
  pass?: string;
  from?: string;
}

const SMTP_CACHE_TTL_MS = 10 * 60_000;
let cachedSmtpSettings: { value: CachedSmtpConfig; expiresAt: number } | null = null;
let inFlightSmtpPromise: Promise<CachedSmtpConfig> | null = null;

// Pooled transporter reuse keyed by SMTP credentials
let cachedTransporterKey = "";
let cachedTransporter: nodemailer.Transporter | null = null;

function getOrCreateTransporter(cfg: CachedSmtpConfig): nodemailer.Transporter {
  const key = `${cfg.host}|${cfg.port}|${cfg.user}|${cfg.pass}`;
  if (cachedTransporter && cachedTransporterKey === key) {
    return cachedTransporter;
  }
  if (cachedTransporter && typeof cachedTransporter.close === "function") {
    try {
      cachedTransporter.close();
    } catch {}
  }
  cachedTransporterKey = key;
  cachedTransporter = nodemailer.createTransport({
    pool: true,
    maxConnections: 3,
    maxMessages: 100,
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 8000,
    tls: {
      rejectUnauthorized: false,
      minVersion: "TLSv1.2",
    },
    requireTLS: cfg.port === 587,
    debug: false,
    logger: false,
  });
  return cachedTransporter;
}

function invalidateSmtpCache() {
  cachedSmtpSettings = null;
  cachedTransporterKey = "";
  if (cachedTransporter && typeof cachedTransporter.close === "function") {
    try {
      cachedTransporter.close();
    } catch {}
  }
  cachedTransporter = null;
}

async function getSMTPSettings(forceRefresh = false): Promise<CachedSmtpConfig> {
  const now = Date.now();
  if (!forceRefresh && cachedSmtpSettings && cachedSmtpSettings.expiresAt > now) {
    return cachedSmtpSettings.value;
  }
  if (!forceRefresh && inFlightSmtpPromise) {
    return inFlightSmtpPromise;
  }

  inFlightSmtpPromise = (async () => {
    try {
      if (db) {
        try {
          const smtpDoc = await getDoc(doc(db, "settings", "smtp"));
          if (smtpDoc.exists()) {
            const data = smtpDoc.data().data;
            if (data && data.host) {
              const cfg: CachedSmtpConfig = {
                host: data.host,
                port: parseInt(data.port || "587", 10),
                user: data.user,
                pass: data.pass,
                from: data.from || data.user,
              };
              cachedSmtpSettings = { value: cfg, expiresAt: Date.now() + SMTP_CACHE_TTL_MS };
              return cfg;
            }
          }
        } catch (error) {
          console.error("Error fetching SMTP settings from Firestore:", error);
        }
      }

      const fallbackCfg: CachedSmtpConfig = {
        host: process.env.SMTP_HOST,
        port: parseInt(process.env.SMTP_PORT || "587", 10),
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
      };
      cachedSmtpSettings = { value: fallbackCfg, expiresAt: Date.now() + SMTP_CACHE_TTL_MS };
      return fallbackCfg;
    } finally {
      inFlightSmtpPromise = null;
    }
  })();

  return inFlightSmtpPromise;
}

// Background email queue so automated workflow triggers never stall UI actions
interface QueuedEmailJob {
  cfg: CachedSmtpConfig;
  to: string | string[];
  subject: string;
  html: string;
  attempts: number;
}
const emailQueue: QueuedEmailJob[] = [];
let emailWorkerRunning = false;

async function processEmailQueue() {
  if (emailWorkerRunning) return;
  emailWorkerRunning = true;
  try {
    while (emailQueue.length > 0) {
      const job = emailQueue.shift()!;
      try {
        const transporter = getOrCreateTransporter(job.cfg);
        await transporter.sendMail({
          from: job.cfg.from,
          to: job.to,
          subject: job.subject,
          html: job.html,
        });
      } catch (err) {
        if (job.attempts < 2) {
          job.attempts += 1;
          emailQueue.push(job);
        } else {
          console.error("Background email delivery failed after retries:", err);
        }
      }
    }
  } finally {
    emailWorkerRunning = false;
  }
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.set("etag", "strong");
  app.use(compression({ threshold: 1024 }));
  app.use(express.json({ limit: "20mb" }));

  // Request timing middleware for API calls
  app.use("/api", (req, res, next) => {
    const start = performance.now();
    const origEnd = res.end.bind(res);
    res.end = ((...args: any[]) => {
      const elapsedMs = Math.round((performance.now() - start) * 10) / 10;
      if (!res.headersSent) {
        res.setHeader("X-Response-Time", `${elapsedMs}ms`);
      }
      if (req.path !== "/health") {
        console.info(`[Perf:api] ${req.method} ${req.originalUrl} -> ${res.statusCode} in ${elapsedMs}ms`);
      }
      return origEnd(...args);
    }) as any;
    next();
  });

  // Shared server-side Gemini client
  const getGeminiClient = () => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return null;
    return new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } }
    });
  };

  // API Routes
  app.get("/api/health", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ status: "ok" });
  });

  app.post("/api/smtp-cache/invalidate", (_req, res) => {
    invalidateSmtpCache();
    res.json({ status: "ok" });
  });

  app.post("/api/templates/parse-questions", async (req, res) => {
    try {
      const { fileName, mimeType, base64Data } = req.body || {};
      if (typeof fileName !== "string" || !fileName.trim() || typeof base64Data !== "string" || !base64Data.trim()) {
        return res.status(400).json({ error: "A valid file name and document payload are required." });
      }

      const lowerName = fileName.toLowerCase().trim();
      if (lowerName.endsWith(".doc")) {
        return res.status(400).json({ error: "Legacy .doc format is not supported. Please upload a .docx or .pdf document." });
      }
      const isPdf = lowerName.endsWith(".pdf") || mimeType === "application/pdf";
      const isDocx =
        lowerName.endsWith(".docx") ||
        mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

      if (!isPdf && !isDocx) {
        return res.status(400).json({ error: "Unsupported file format. Only .docx and .pdf files are supported." });
      }

      const cleanBase64 = base64Data.includes(",") ? base64Data.split(",").pop() || "" : base64Data;
      const buffer = Buffer.from(cleanBase64, "base64");
      const maxBytes = 10 * 1024 * 1024;

      if (buffer.length === 0) {
        return res.status(400).json({ error: "The uploaded file is empty (0 bytes)." });
      }
      if (buffer.length > maxBytes) {
        return res.status(413).json({ error: "File size exceeds the 10 MB maximum limit." });
      }

      const ai = getGeminiClient();
      if (!ai) {
        return res.status(500).json({ error: "Gemini API key is not configured. Please check Settings > Secrets." });
      }

      const defaultTemplateName = fileName
        .replace(/\.(docx|pdf)$/i, "")
        .trim();

      let extractedDocxHtml = "";
      if (isDocx) {
        try {
          const [htmlRes, rawRes] = await Promise.all([
            mammoth.convertToHtml({ buffer }),
            mammoth.extractRawText({ buffer })
          ]);
          const plainText = (rawRes.value || "").trim();
          if (plainText.length < 10) {
            return res.status(422).json({
              error: "The uploaded Word (.docx) document appears empty or contains no readable text."
            });
          }
          extractedDocxHtml = htmlRes.value || plainText;
        } catch (err: any) {
          console.error("Failed to read .docx file:", err);
          return res.status(422).json({
            error: "Unable to read this Word (.docx) file. Please ensure it is a valid, unencrypted .docx document."
          });
        }
      }

      const systemInstruction = `You extract structured assessment questions strictly from uploaded training/SOP documents.
Rules:
1. Extract ONLY questions explicitly present in the document. Never invent or hallucinate questions.
2. For multiple choice questions, use type "mcq" and extract every option cleanly (strip leading "A.", "B)", "(1)" option markers if present so each option contains only the option text).
3. For True/False questions, use type "true_false".
4. For open-ended, essay, or paragraph explanation questions (with no fixed answer choices), use type "descriptive".
5. For short fill-in / factual questions without options, use "short_answer" if a short answer key is provided, otherwise use "descriptive" if it is an open descriptive question.
6. Identify "correctAnswer" ONLY when explicitly marked in the document (e.g., "Answer: B", "Correct: ...", bold/<strong> text on an option, underline, checkmark ✓, or an Answer Key section at the end).
   - For "mcq", return the exact text of the marked option (or its letter if needed).
   - For "true_false", return "True" or "False".
   - If NO correct answer is indicated in the document for a question, return "" (empty string). NEVER guess an unmarked answer.
7. Strip leading question numbers like "1.", "Q1.", "1)" from "text".
8. If the file is a scanned/image-only PDF with illegible text or contains no extractable questions, set "unreadableOrScanned": true and "questions": [].`;

      const schema = {
        type: "object",
        properties: {
          unreadableOrScanned: { type: "boolean" },
          description: { type: "string" },
          instructions: { type: "string" },
          skillCategory: { type: "string" },
          difficulty: { type: "string", enum: ["easy", "medium", "hard"] },
          questions: {
            type: "array",
            items: {
              type: "object",
              properties: {
                text: { type: "string" },
                type: { type: "string", enum: ["mcq", "true_false", "descriptive", "short_answer", "multi_select"] },
                options: { type: "array", items: { type: "string" } },
                correctAnswer: { type: "string" },
                marks: { type: "number" }
              },
              required: ["text", "type"]
            }
          }
        },
        required: ["unreadableOrScanned", "questions"]
      };

      const inputContent = isPdf
        ? [
            {
              type: "document" as const,
              mime_type: "application/pdf",
              data: cleanBase64
            },
            {
              type: "text" as const,
              text: `Extract all assessment questions, options, question types, and any explicitly marked correct answers from "${fileName}".`
            }
          ]
        : `Analyze the following HTML extracted from Word document "${fileName}" (note <strong>/<b> tags often indicate correct answers) and extract all assessment questions, options, question types, and explicitly marked correct answers:\n\n${extractedDocxHtml.slice(0, 180000)}`;

      const runExtraction = () =>
        ai.interactions.create({
          model: "gemini-4-hydrogen",
          input: inputContent,
          system_instruction: systemInstruction,
          generation_config: { thinking_level: "low" },
          store: false,
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema
          }
        });

      let interaction: any;
      try {
        interaction = await runExtraction();
      } catch (firstErr: any) {
        const firstStatus = Number(firstErr?.status || firstErr?.statusCode || 0);
        const firstMsg = String(firstErr?.message || "");
        if (firstStatus === 503 || firstMsg.includes("503") || firstMsg.includes("high demand") || firstMsg.includes("UNAVAILABLE")) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          interaction = await runExtraction();
        } else {
          throw firstErr;
        }
      }

      const rawOutput = interaction.output_text?.trim();
      if (!rawOutput) {
        return res.status(502).json({ error: "No response received from question extraction service." });
      }

      let parsed: any;
      try {
        parsed = JSON.parse(rawOutput);
      } catch {
        return res.status(502).json({ error: "Could not parse extracted questions response. Please try again." });
      }

      const rawQuestions = Array.isArray(parsed?.questions) ? parsed.questions : [];
      if (parsed?.unreadableOrScanned && rawQuestions.length === 0) {
        return res.status(422).json({
          error: isPdf
            ? "Could not extract readable text from this PDF (it may be scanned or image-only). Please upload a text-based PDF or Word (.docx) document."
            : "No readable questions were found in this document."
        });
      }

      const stripOptionPrefix = (opt: string) =>
        String(opt || "")
          .replace(/^\s*(?:\(?[A-Za-z0-9]{1,2}[.)]\s*)/, "")
          .trim();

      const cleanedQuestions = rawQuestions
        .map((q: any, idx: number) => {
          const text = String(q?.text || "").replace(/^\s*(?:Q\.?\s*\d+|\d+[.)])\s*/i, "").trim();
          if (!text) return null;

          let type: "mcq" | "true_false" | "short_answer" | "descriptive" | "multi_select" =
            ["mcq", "true_false", "descriptive", "short_answer", "multi_select"].includes(q?.type)
              ? q.type
              : "mcq";

          let options: string[] | undefined;
          if (type === "mcq" || type === "multi_select") {
            const rawOpts = Array.isArray(q?.options)
              ? q.options.map((o: any) => stripOptionPrefix(String(o || ""))).filter(Boolean)
              : [];
            if (rawOpts.length >= 2) {
              options = rawOpts;
            } else {
              // No choices present in doc -> fallback cleanly to descriptive
              type = "descriptive";
              options = undefined;
            }
          }

          let correctAnswer: string | string[] | undefined = undefined;
          const rawAns = String(q?.correctAnswer || "").trim();

          if (type === "mcq" && options) {
            if (rawAns) {
              const strippedAns = stripOptionPrefix(rawAns);
              const exactMatch = options.find(
                (o) => o.toLowerCase() === rawAns.toLowerCase() || o.toLowerCase() === strippedAns.toLowerCase()
              );
              if (exactMatch) {
                correctAnswer = exactMatch;
              } else {
                // Match single-letter answer reference like "A", "B", "Option C", "Answer: D"
                const letterMatch = rawAns.match(/(?:answer\s*[:\-]?\s*|option\s*)?([A-Za-z])\b/i);
                if (letterMatch) {
                  const optIndex = letterMatch[1].toUpperCase().charCodeAt(0) - 65;
                  if (optIndex >= 0 && optIndex < options.length) {
                    correctAnswer = options[optIndex];
                  }
                }
              }
            }
          } else if (type === "multi_select" && options) {
            if (rawAns) {
              const parts = rawAns.split(/[,;|]/).map((s) => stripOptionPrefix(s)).filter(Boolean);
              const matched = parts
                .map((p) => {
                  const found = options!.find((o) => o.toLowerCase() === p.toLowerCase());
                  if (found) return found;
                  const letter = p.match(/^([A-Za-z])$/);
                  if (letter) {
                    const idx2 = letter[1].toUpperCase().charCodeAt(0) - 65;
                    return options![idx2];
                  }
                  return "";
                })
                .filter(Boolean);
              if (matched.length > 0) correctAnswer = matched;
            }
          } else if (type === "true_false") {
            if (/^(true|t|yes)$/i.test(rawAns)) correctAnswer = "True";
            else if (/^(false|f|no)$/i.test(rawAns)) correctAnswer = "False";
          } else if (type === "short_answer") {
            if (rawAns) correctAnswer = rawAns;
          }

          const hasAnswer =
            type === "descriptive" ||
            (Array.isArray(correctAnswer) ? correctAnswer.length > 0 : Boolean(correctAnswer && String(correctAnswer).trim()));

          return {
            id: `imp_${Date.now().toString(36)}_${idx}`,
            text,
            type,
            ...(options ? { options } : {}),
            ...(correctAnswer !== undefined ? { correctAnswer } : {}),
            marks: 0,
            missingAnswer: !hasAnswer
          };
        })
        .filter(Boolean) as Array<any>;

      if (cleanedQuestions.length === 0) {
        return res.status(422).json({
          error: isPdf
            ? "No valid questions were extracted from this PDF. If it is a scanned document, please upload a searchable PDF or Word (.docx) file."
            : "No valid questions were found in this Word document."
        });
      }

      const baseMark = Math.floor(100 / cleanedQuestions.length);
      const remainder = 100 % cleanedQuestions.length;
      const distributed = cleanedQuestions.map((q, i) => ({
        ...q,
        marks: i === cleanedQuestions.length - 1 ? baseMark + remainder : baseMark
      }));

      const missingAnswerCount = distributed.filter((q) => q.missingAnswer).length;

      return res.json({
        name: defaultTemplateName,
        description: typeof parsed?.description === "string" ? parsed.description.trim() : "",
        instructions: typeof parsed?.instructions === "string" ? parsed.instructions.trim() : "",
        skillCategory: typeof parsed?.skillCategory === "string" ? parsed.skillCategory.trim() : "",
        duration: Math.max(15, distributed.length * 2),
        difficulty: ["easy", "medium", "hard"].includes(parsed?.difficulty) ? parsed.difficulty : "medium",
        passMark: 80,
        totalMarks: 100,
        questions: distributed,
        sourceFileName: fileName,
        missingAnswerCount
      });
    } catch (error: any) {
      console.error("Error parsing question document:", error);
      const status = Number(error?.status || error?.statusCode || 500);
      const msg = String(error?.message || "Failed to extract questions from document.");

      if (status === 400 || msg.includes("API_KEY_INVALID")) {
        return res.status(400).json({ error: "Invalid Gemini API key. Please check Settings > Secrets." });
      }
      if (status === 403 || msg.includes("PERMISSION_DENIED")) {
        return res.status(403).json({ error: "Gemini API access denied. Please check your API key in Settings > Secrets." });
      }
      if (status === 429 || msg.includes("RESOURCE_EXHAUSTED")) {
        return res.status(429).json({ error: "Gemini API rate limit reached. Please wait a moment and try again." });
      }
      if (status === 503 || msg.includes("503") || msg.includes("high demand") || msg.includes("UNAVAILABLE")) {
        return res.status(503).json({ error: "The question extraction service is temporarily busy. Please try again in a moment." });
      }
      return res.status(500).json({ error: msg });
    }
  });

  const resolveScopedCol = (baseCollection: string, envId?: string) => {
    const cleanEnv = String(envId || "production").trim();
    if (!cleanEnv || cleanEnv === "production") return baseCollection;
    const sanitized = cleanEnv.replace(/[^a-zA-Z0-9_-]/g, "_");
    return `${baseCollection}_${sanitized}`;
  };

  app.delete("/api/training-registers/:id", async (req, res) => {
    if (!db) {
      return res.status(500).json({ error: "Database not initialized on server." });
    }
    const registerId = String(req.params.id || "").trim();
    if (!registerId) {
      return res.status(400).json({ error: "Training register ID is required." });
    }

    const callerUid = String(req.body?.uid || req.headers["x-user-uid"] || "").trim();
    const callerEmail = String(req.body?.email || req.headers["x-user-email"] || "").toLowerCase().trim();
    const envId = String(req.body?.envId || req.query?.envId || req.headers["x-env-id"] || "production").trim();

    if (!callerUid && !callerEmail) {
      return res.status(401).json({ error: "Unauthorized: caller identity is required." });
    }

    try {
      const scopedUsersCol = resolveScopedCol("users", envId);
      const findCallerDoc = async (colName: string): Promise<Record<string, any> | null> => {
        if (callerUid) {
          const byId = await getDoc(doc(db, colName, callerUid));
          if (byId.exists()) return byId.data() as Record<string, any>;
          const byUidField = await getDocs(query(collection(db, colName), where("uid", "==", callerUid), limit(1)));
          if (!byUidField.empty) return byUidField.docs[0].data() as Record<string, any>;
        }
        if (callerEmail) {
          const byEmailId = await getDoc(doc(db, colName, callerEmail));
          if (byEmailId.exists()) return byEmailId.data() as Record<string, any>;
          const byEmailField = await getDocs(query(collection(db, colName), where("email", "==", callerEmail), limit(1)));
          if (!byEmailField.empty) return byEmailField.docs[0].data() as Record<string, any>;
        }
        return null;
      };

      let userData = await findCallerDoc(scopedUsersCol);
      if (!userData && scopedUsersCol !== "users") {
        userData = await findCallerDoc("users");
      }

      if (!userData) {
        return res.status(403).json({ error: "Forbidden: caller account not found." });
      }
      if (userData.status === "inactive") {
        return res.status(403).json({ error: "Forbidden: inactive users cannot delete training registers." });
      }

      const resolvedEmail = String(userData.email || callerEmail || "").toLowerCase().trim();
      const userRoles: string[] = Array.isArray(userData.roles) && userData.roles.length > 0
        ? userData.roles
        : userData.role
        ? [userData.role]
        : [];

      const isAuthorizedDeleter =
        resolvedEmail === "ganesh@symetricsystems.com" ||
        resolvedEmail === "ganesh123eee@gmail.com" ||
        userRoles.includes("super_admin") ||
        userRoles.includes("hr_admin");

      if (!isAuthorizedDeleter) {
        return res.status(403).json({
          error: "Forbidden: Only Super Admin and HR Admin are permitted to delete training registers."
        });
      }

      const scopedRegistersCol = resolveScopedCol("training_registers", envId);
      await deleteDoc(doc(db, scopedRegistersCol, registerId));
      return res.json({ status: "ok", id: registerId });
    } catch (error: any) {
      console.error("Failed to delete training register on server:", error);
      return res.status(500).json({ error: error?.message || "Failed to delete training register." });
    }
  });

  const maskEmailOrUser = (val?: string) => {
    if (!val) return "Not Set";
    if (val.includes("@")) {
      return val.replace(/(^.).*(@.*$)/, "$1***$2");
    }
    return val.length <= 2 ? "***" : `${val.slice(0, 2)}***`;
  };

  app.get("/api/smtp-status", async (req, res) => {
    const forceRefresh = req.query.refresh === "1";
    const { host, port, user, pass, from } = await getSMTPSettings(forceRefresh);
    const isConfigured = !!(host && port && user && pass);
    res.setHeader("Cache-Control", forceRefresh ? "no-store" : "public, max-age=30, stale-while-revalidate=60");
    res.json({
      SMTP_HOST: !!host,
      SMTP_PORT: !!port,
      SMTP_USER: !!user,
      SMTP_PASS: !!pass,
      SMTP_FROM: !!from,
      host: host || "Not Set",
      port: port || "Not Set",
      user: maskEmailOrUser(user),
      from: from || "Not Set",
      configured: isConfigured
    });
  });

  app.post("/api/send-email", async (req, res) => {
    const { to, subject, html, background } = req.body || {};

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const recipients = Array.isArray(to) ? to : typeof to === "string" ? to.split(",").map((s) => s.trim()).filter(Boolean) : [];
    const hasValidRecipients = recipients.length > 0 && recipients.length <= 50 && recipients.every((r) => typeof r === "string" && emailRegex.test(r));

    if (!hasValidRecipients || typeof subject !== "string" || !subject.trim() || subject.length > 300 || typeof html !== "string" || !html.trim() || html.length > 500000) {
      return res.status(400).json({ error: "Invalid email payload: valid recipient email(s), subject (<= 300 chars), and html (<= 500KB) are required." });
    }

    // Check for SMTP configuration (uses 10-minute server cache)
    const smtpCfg = await getSMTPSettings();
    const { host, port, user, pass, from } = smtpCfg;

    if (!host || !user || !pass) {
      console.warn("SMTP configuration is missing. Email not sent.");
      return res.status(200).json({ 
        status: "warning", 
        message: "Email not sent because SMTP configuration is missing. Please configure SMTP_HOST, SMTP_PORT, SMTP_USER, and SMTP_PASS in the Secrets panel." 
      });
    }

    if (background === true) {
      emailQueue.push({
        cfg: smtpCfg,
        to,
        subject,
        html,
        attempts: 0
      });
      void processEmailQueue();
      return res.status(202).json({ status: "ok", queued: true, message: "Email queued for delivery" });
    }

    try {
      const transporter = getOrCreateTransporter(smtpCfg);
      await transporter.sendMail({
        from,
        to,
        subject,
        html,
      });

      res.json({ status: "ok", message: "Email sent successfully" });
    } catch (error: any) {
      console.error("Failed to send email:", error);
      
      let errorMessage = "Failed to send email";
      let details = error.message || String(error);

      if (details.includes("535 5.7.139")) {
        errorMessage = "Microsoft 365 SMTP Authentication Failed";
        details = "The SMTP server (Office 365) rejected your login. This is a common security restriction in Microsoft 365.\n\nREQUIRED ACTIONS:\n1. ENABLE SMTP AUTH: Open Microsoft 365 Admin Center > Users > Active Users > Select User > Mail > Manage email apps > Check 'Authenticated SMTP' and Save.\n2. APP PASSWORD: If you have Multi-Factor Authentication (MFA) enabled, you MUST generate and use an 'App Password' instead of your regular password.\n3. DISABLE SECURITY DEFAULTS: If the above doesn't work, your organization might have 'Security Defaults' enabled which blocks SMTP AUTH. This must be disabled in Azure AD / Entra ID by an admin.\n\nOfficial Microsoft Guide: https://aka.ms/smtp-auth-disabled";
      } else if (details.includes("ECONNREFUSED") || details.includes("ENOTFOUND")) {
        errorMessage = "SMTP Connection Failed";
        details = `Could not connect to SMTP host ${host} on port ${port}. Please check your host and port settings. If using Office 365, ensure host is 'smtp.office365.com' and port is 587.`;
      } else if (details.includes("ETIMEDOUT")) {
        errorMessage = "Connection Timeout";
        details = `Connection to ${host} timed out. Please check your network or firewall settings.`;
      }

      res.status(500).json({ error: errorMessage, details });
    }
  });

  // Cache static logo and public assets
  app.use("/logo.svg", (_req, res, next) => {
    res.setHeader("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
    next();
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(
      "/assets",
      express.static(path.join(distPath, "assets"), {
        maxAge: "365d",
        immutable: true,
        etag: true
      })
    );
    app.use(
      express.static(distPath, {
        maxAge: "1d",
        etag: true,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith("index.html")) {
            res.setHeader("Cache-Control", "no-cache");
          }
        }
      })
    );
    app.get('*', (req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();

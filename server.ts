import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import nodemailer from "nodemailer";
import dotenv from "dotenv";
import fs from "fs";
import { initializeApp } from "firebase/app";
import { getFirestore, doc, getDoc, deleteDoc, collection, query, where, getDocs, limit } from "firebase/firestore";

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

async function getSMTPSettings() {
  // Try to get from Firestore first
  if (db) {
    try {
      const smtpDoc = await getDoc(doc(db, "settings", "smtp"));
      if (smtpDoc.exists()) {
        const data = smtpDoc.data().data;
        if (data && data.host) {
          console.log("Using SMTP settings from Firestore");
          return {
            host: data.host,
            port: parseInt(data.port),
            user: data.user,
            pass: data.pass,
            from: data.from || data.user
          };
        }
      }
    } catch (error) {
      console.error("Error fetching SMTP settings from Firestore:", error);
    }
  }

  // Fallback to environment variables
  console.log("Using SMTP settings from environment variables");
  return {
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT || "587"),
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    from: process.env.SMTP_FROM || process.env.SMTP_USER
  };
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  // API Routes
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok" });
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
    const { host, port, user, pass, from } = await getSMTPSettings();
    const isConfigured = !!(host && port && user && pass);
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
    const { to, subject, html } = req.body || {};

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const recipients = Array.isArray(to) ? to : typeof to === "string" ? to.split(",").map((s) => s.trim()).filter(Boolean) : [];
    const hasValidRecipients = recipients.length > 0 && recipients.length <= 50 && recipients.every((r) => typeof r === "string" && emailRegex.test(r));

    if (!hasValidRecipients || typeof subject !== "string" || !subject.trim() || subject.length > 300 || typeof html !== "string" || !html.trim() || html.length > 500000) {
      return res.status(400).json({ error: "Invalid email payload: valid recipient email(s), subject (<= 300 chars), and html (<= 500KB) are required." });
    }

    // Check for SMTP configuration
    const { host, port, user, pass, from } = await getSMTPSettings();

    if (!host || !user || !pass) {
      console.warn("SMTP configuration is missing. Email not sent.");
      console.log("Email that would have been sent:", { to: recipients, subject });
      // We'll return 200 but with a warning to avoid breaking the frontend
      return res.status(200).json({ 
        status: "warning", 
        message: "Email not sent because SMTP configuration is missing. Please configure SMTP_HOST, SMTP_PORT, SMTP_USER, and SMTP_PASS in the Secrets panel." 
      });
    }

    try {
      const transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465, // true for 465, false for other ports
        auth: {
          user,
          pass,
        },
        // Aggressive timeouts so unconfigured/slow SMTP servers never hang the request
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 8000,
        tls: {
          // Do not fail on invalid certs
          rejectUnauthorized: false,
          minVersion: 'TLSv1.2'
        },
        // Force STARTTLS for port 587
        requireTLS: port === 587,
        debug: false,
        logger: false
      });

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

      // Specific handling for Microsoft 365 / Outlook authentication errors
      // Error 535 5.7.139 is a very common Office 365 error indicating SMTP AUTH is disabled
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

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();

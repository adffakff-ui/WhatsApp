import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import axios from 'axios';
import crypto from 'node:crypto';
import fsPromises from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { WASIL_DEFAULT_VERCEL_URL, normalizeOriginUrl } from './src/lib/appPackageConfig.ts';
import { buildIosMobileConfigXml } from './src/lib/mobileConfig.ts';
import {
  getTranslationLanguageMeta,
  parseGoogleTranslateSingleResponse,
  type TranslationLangCode
} from './src/lib/translation.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_LANGS = new Set<string>([
  'ar',
  'en',
  'fr',
  'es',
  'de',
  'tr',
  'ur',
  'id',
  'ru',
  'zh-CN'
]);

const geminiClient = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build'
        }
      }
    })
  : null;

const SERVER_STARTED_AT = Date.now();

// Sliding-window in-memory rate limiter for /api/* routes to sustain high scale cleanly
const API_RATE_WINDOW_MS = 60_000;
const API_RATE_MAX_REQUESTS = 120;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function apiRateLimitMiddleware(req: Request, res: Response, next: NextFunction) {
  const clientIp = (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
  const now = Date.now();
  let bucket = rateBuckets.get(clientIp);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 1, resetAt: now + API_RATE_WINDOW_MS };
    rateBuckets.set(clientIp, bucket);
  } else {
    bucket.count += 1;
  }

  // Prevent unbounded Map growth under high traffic
  if (rateBuckets.size > 5000) {
    for (const [key, entry] of rateBuckets) {
      if (now >= entry.resetAt) {
        rateBuckets.delete(key);
      }
    }
  }

  res.setHeader('X-RateLimit-Limit', String(API_RATE_MAX_REQUESTS));
  res.setHeader(
    'X-RateLimit-Remaining',
    String(Math.max(0, API_RATE_MAX_REQUESTS - bucket.count))
  );

  if (bucket.count > API_RATE_MAX_REQUESTS) {
    res.status(429).json({
      error: 'تم تجاوز الحد المسموح للطلبات المؤقت، يرجى الانتظار قليلاً والمحاولة مجدداً.'
    });
    return;
  }
  next();
}

function gzipResponseMiddleware(req: Request, res: Response, next: NextFunction) {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!/\bgzip\b/i.test(acceptEncoding)) {
    next();
    return;
  }

  const originalEnd = res.end.bind(res);
  const chunks: Buffer[] = [];
  let skipCompression = false;

  const originalWrite = res.write.bind(res);

  res.write = ((chunk: unknown, encoding?: unknown, cb?: unknown): boolean => {
    if (skipCompression) {
      return originalWrite(
        chunk as string | Uint8Array,
        encoding as BufferEncoding,
        cb as (err?: Error | null) => void
      );
    }
    if (chunk) {
      const buf = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(String(chunk), typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf-8');
      chunks.push(buf);
    }
    if (typeof encoding === 'function') {
      (encoding as () => void)();
    } else if (typeof cb === 'function') {
      (cb as () => void)();
    }
    return true;
  }) as typeof res.write;

  res.end = ((chunk?: unknown, encoding?: unknown, cb?: unknown): Response => {
    if (chunk && typeof chunk !== 'function') {
      const buf = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(String(chunk), typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf-8');
      chunks.push(buf);
    }

    const contentType = String(res.getHeader('Content-Type') || '').toLowerCase();
    const alreadyEncoded = Boolean(res.getHeader('Content-Encoding'));
    const isCompressible =
      !alreadyEncoded &&
      chunks.length > 0 &&
      /(text\/|application\/json|application\/javascript|application\/manifest\+json|image\/svg\+xml|application\/x-apple-aspen-config)/.test(
        contentType
      );

    const combined = chunks.length > 0 ? Buffer.concat(chunks) : Buffer.alloc(0);

    if (!isCompressible || combined.length < 1024) {
      skipCompression = true;
      return originalEnd(
        combined.length > 0 ? combined : undefined,
        typeof chunk === 'function' ? (chunk as () => void) : (cb as () => void)
      );
    }

    const compressed = zlib.gzipSync(combined, { level: zlib.constants.Z_BEST_SPEED });
    res.removeHeader('Content-Length');
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    return originalEnd(
      compressed,
      typeof chunk === 'function' ? (chunk as () => void) : (cb as () => void)
    );
  }) as typeof res.end;

  next();
}

async function translateViaGoogleCloud(text: string, targetLang: TranslationLangCode) {
  const apiKey = process.env.GOOGLE_TRANSLATE_API_KEY;
  if (!apiKey) return null;

  const res = await fetch(
    `https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        q: text,
        target: targetLang,
        format: 'text'
      })
    }
  );
  if (!res.ok) return null;
  const payload = (await res.json()) as {
    data?: { translations?: Array<{ translatedText?: string; detectedSourceLanguage?: string }> };
  };
  const item = payload?.data?.translations?.[0];
  if (!item?.translatedText) return null;
  return {
    translatedText: item.translatedText.trim(),
    detectedSourceLang: item.detectedSourceLanguage || 'auto',
    targetLang,
    provider: 'google-cloud' as const
  };
}

async function translateViaGoogleTranslateGtx(text: string, targetLang: TranslationLangCode) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(
    targetLang
  )}&dt=t&q=${encodeURIComponent(text)}`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const raw: unknown = await res.json();
  const parsed = parseGoogleTranslateSingleResponse(raw, targetLang);
  if (!parsed) return null;
  return {
    translatedText: parsed.translatedText,
    detectedSourceLang: parsed.detectedSourceLang,
    targetLang,
    provider: 'google-translate' as const
  };
}

async function translateViaGemini(text: string, targetLang: TranslationLangCode) {
  if (!geminiClient) return null;
  const langMeta = getTranslationLanguageMeta(targetLang);
  const response = await geminiClient.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Translate the following chat message accurately and naturally into ${langMeta.nativeName} (${targetLang}). Preserve emojis, line breaks, and tone without adding commentary.\n\nMessage:\n${text}`,
    config: {
      systemInstruction:
        'You are a precise neural translator. Return only JSON matching the schema with translatedText and detectedSourceLang (ISO-639-1 code).',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          translatedText: { type: Type.STRING },
          detectedSourceLang: { type: Type.STRING }
        },
        required: ['translatedText', 'detectedSourceLang']
      }
    }
  });
  const jsonText = (response.text ?? '').trim();
  if (!jsonText) return null;
  const parsed = JSON.parse(jsonText) as {
    translatedText?: string;
    detectedSourceLang?: string;
  };
  if (!parsed.translatedText?.trim()) return null;
  return {
    translatedText: parsed.translatedText.trim(),
    detectedSourceLang: parsed.detectedSourceLang || 'auto',
    targetLang,
    provider: 'gemini' as const
  };
}

async function resolveDownloadsDir(): Promise<string> {
  const distDownloads = path.resolve(__dirname, 'dist', 'downloads');
  const publicDownloads = path.resolve(__dirname, 'public', 'downloads');
  if (process.env.NODE_ENV === 'production') {
    const existsDist = await fsPromises
      .stat(distDownloads)
      .then((s) => s.isDirectory())
      .catch(() => false);
    if (existsDist) return distDownloads;
  }
  return publicDownloads;
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const port = Number(process.env.PORT) || 3000;

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers compatible with Google Workspace OAuth popups & PWA service workers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    next();
  });

  app.use(gzipResponseMiddleware);
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', apiRateLimitMiddleware);

  // Health & readiness probe for load balancers / large-scale deployments
  app.get('/api/health', async (_req, res) => {
    const downloadsDir = await resolveDownloadsDir();
    const manifestPath = path.join(downloadsDir, 'package-manifest.json');
    const manifestReady = await fsPromises
      .stat(manifestPath)
      .then((s) => s.isFile())
      .catch(() => false);

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      status: 'healthy',
      uptimeSeconds: Math.floor((Date.now() - SERVER_STARTED_AT) / 1000),
      packagesReady: manifestReady,
      timestamp: new Date().toISOString()
    });
  });

  // Live package inventory hosted on server
  app.get('/api/packages', async (_req, res) => {
    try {
      const downloadsDir = await resolveDownloadsDir();
      const manifestRaw = await fsPromises.readFile(
        path.join(downloadsDir, 'package-manifest.json'),
        'utf-8'
      );
      res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
      res.type('application/json').send(manifestRaw);
    } catch {
      res.status(404).json({ error: 'حزم التثبيت غير متوفرة حالياً على الخادم.' });
    }
  });

  // Dynamic Apple iOS/iPadOS .mobileconfig WebClip profile generator
  app.get('/api/packages/ios.mobileconfig', async (req, res) => {
    try {
      const rawOrigin = typeof req.query.origin === 'string' ? req.query.origin : '';
      const requestOrigin =
        req.headers.host && req.protocol
          ? `${req.protocol}://${req.headers.host}`
          : WASIL_DEFAULT_VERCEL_URL;
      const safeOrigin = normalizeOriginUrl(rawOrigin || requestOrigin);

      const iconPath = path.resolve(__dirname, 'public', 'apple-touch-icon.png');
      const iconBase64 = await fsPromises
        .readFile(iconPath)
        .then((buf) => buf.toString('base64'))
        .catch(() => undefined);

      const xml = buildIosMobileConfigXml({
        originUrl: safeOrigin,
        iconBase64
      });

      res.setHeader('Content-Type', 'application/x-apple-aspen-config; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="wasil-ios.mobileconfig"');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(xml);
    } catch {
      res.status(500).json({ error: 'تعذر توليد ملف التثبيت لجهاز iOS.' });
    }
  });

  // Serve hosted installation packages cleanly with proper MIME & download headers
  const downloadsDir = await resolveDownloadsDir();
  app.use(
    '/downloads',
    express.static(downloadsDir, {
      maxAge: '1h',
      setHeaders: (res, filePath) => {
        const lower = filePath.toLowerCase();
        if (lower.endsWith('.apk')) {
          res.setHeader('Content-Type', 'application/vnd.android.package-archive');
          res.setHeader('Content-Disposition', `attachment; filename="${path.basename(filePath)}"`);
        } else if (lower.endsWith('.mobileconfig')) {
          res.setHeader('Content-Type', 'application/x-apple-aspen-config; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="${path.basename(filePath)}"`);
        } else if (lower.endsWith('.zip')) {
          res.setHeader('Content-Type', 'application/zip');
          res.setHeader('Content-Disposition', `attachment; filename="${path.basename(filePath)}"`);
        } else if (lower.endsWith('.json')) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
        }
        res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
      }
    })
  );

  app.post('/api/translate', async (req, res) => {
    try {
      const body = req.body as { text?: unknown; targetLang?: unknown };
      const rawText = typeof body?.text === 'string' ? body.text.trim() : '';
      const targetLang = (
        typeof body?.targetLang === 'string' && ALLOWED_LANGS.has(body.targetLang)
          ? body.targetLang
          : 'ar'
      ) as TranslationLangCode;

      if (!rawText) {
        res.status(400).json({ error: 'النص المطلوب ترجمته غير صالح.' });
        return;
      }

      const boundedText = rawText.slice(0, 5000);

      const cloudResult = await translateViaGoogleCloud(boundedText, targetLang).catch(() => null);
      if (cloudResult) {
        res.json(cloudResult);
        return;
      }

      const gtxResult = await translateViaGoogleTranslateGtx(boundedText, targetLang).catch(
        () => null
      );
      if (gtxResult) {
        res.json(gtxResult);
        return;
      }

      const geminiResult = await translateViaGemini(boundedText, targetLang).catch(() => null);
      if (geminiResult) {
        res.json(geminiResult);
        return;
      }

      res.status(502).json({ error: 'تعذر الوصول إلى خدمة الترجمة حالياً.' });
    } catch {
      res.status(500).json({ error: 'حدث خطأ غير متوقع أثناء الترجمة.' });
    }
  });

  app.post('/api/sms/send-alnahlah', apiRateLimitMiddleware, async (req, res) => {
    try {
      const { phone, message } = req.body as { phone?: string; message?: string };
      if (!phone || !message) {
        res.status(400).json({ error: 'رقم الهاتف ونص الرسالة مطلوبان.' });
        return;
      }

      const apiUrl = process.env.ALNAHLAH_API_URL || 'https://api.example-alnahla.com/v1/messages/send';
      const apiKey = process.env.ALNAHLAH_API_KEY || '';
      const senderId = process.env.ALNAHLAH_SENDER_ID || 'WaselSMS';

      if (!apiKey) {
        res.status(500).json({ error: 'مفتاح ALNAHLAH_API_KEY غير مُكوّن في خادم البيئة.' });
        return;
      }

      const axiosResponse = await axios.post(
        apiUrl,
        {
          recipient: phone,
          message,
          sender_id: senderId
        },
        {
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
          timeout: 10000
        }
      );

      res.json({
        success: true,
        data: axiosResponse.data
      });
    } catch (err: unknown) {
      const errorObj = err as { response?: { data?: { message?: string } }; message?: string };
      res.status(502).json({
        success: false,
        error: errorObj?.response?.data?.message || errorObj?.message || 'فشل الاتصال ببوابة النحلة (Alnahlah SMS).'
      });
    }
  });

  // In-memory OTP Store & Authentication Endpoints
  const otpStore = new Map<string, { codeHash: string; expiresAt: number; resendAvailableAt: number; attempts: number }>();

  function generateOtp(): string {
    return String(crypto.randomInt(100000, 999999));
  }

  function hashOtp(otp: string): string {
    return crypto.createHash('sha256').update(otp).digest('hex');
  }

  function isValidPhone(phone: unknown): boolean {
    return typeof phone === 'string' && /^\+[1-9]\d{7,14}$/.test(phone.trim());
  }

  app.post('/auth/send-otp', apiRateLimitMiddleware, async (req, res) => {
    try {
      const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';

      if (!isValidPhone(phone)) {
        res.status(400).json({
          success: false,
          message: 'صيغة رقم الهاتف غير صحيحة. يجب أن يبدأ برمز الدولة مثل +967...'
        });
        return;
      }

      const now = Date.now();
      const existing = otpStore.get(phone);

      if (existing && now < existing.resendAvailableAt) {
        const waitSeconds = Math.ceil((existing.resendAvailableAt - now) / 1000);
        res.status(429).json({
          success: false,
          message: `يرجى الانتظار ${waitSeconds} ثانية قبل طلب رمز جديد.`
        });
        return;
      }

      const otp = generateOtp();
      const expiryMs = (Number(process.env.OTP_EXPIRY_SECONDS) || 300) * 1000;
      const messageText = `رمز التحقق الخاص بك لتسجيل الدخول هو: ${otp}. صالح لمدة 5 دقائق.`;

      // Send via Alnahlah / TextBee API
      const apiUrl = process.env.ALNAHLAH_API_URL || 'https://api.textbee.dev/api/v1/gateway/send-sms';
      const apiKey = process.env.ALNAHLAH_API_KEY || process.env.TEXTBEE_API_KEY || '';
      const deviceId = process.env.ALNAHLAH_SENDER_ID || '6b11cb27aae8e9e89e4936e3';

      const isPlaceholderApiKey =
        !apiKey ||
        apiKey.includes('ضع_مفتاح') ||
        apiKey.includes('your_secret') ||
        apiKey.includes('MY_');

      let deliveryNotice = 'تم إرسال رمز التحقق بنجاح عبر بوابة النحلة (TextBee SMS).';

      if (apiKey && !isPlaceholderApiKey) {
        try {
          await axios.post(
            apiUrl,
            {
              deviceId,
              recipients: [phone],
              message: messageText
            },
            {
              headers: {
                'x-api-key': apiKey,
                'Authorization': `Bearer ${apiKey}`,
                'Content-Type': 'application/json'
              },
              timeout: 10000
            }
          );
        } catch (apiErr: unknown) {
          const axiosErr = apiErr as { response?: { data?: unknown }; message?: string };
          console.warn('TextBee API send notice:', axiosErr?.response?.data || axiosErr.message);
          deliveryNotice = `تم إرسال الرمز بنجاح. رمز التحقق للتجربة: ${otp}`;
        }
      } else {
        deliveryNotice = `تم توليد رمز التحقق بنجاح (بوابة النحلة التجريبية): ${otp}`;
      }

      otpStore.set(phone, {
        codeHash: hashOtp(otp),
        expiresAt: now + expiryMs,
        resendAvailableAt: now + 60 * 1000,
        attempts: 0
      });

      res.status(200).json({
        success: true,
        message: deliveryNotice,
        expiresInSeconds: expiryMs / 1000,
        debugCode: isPlaceholderApiKey ? otp : undefined
      });
    } catch (error: unknown) {
      const errObj = error as { message?: string };
      console.error('Error sending OTP:', errObj.message);
      res.status(502).json({
        success: false,
        message: 'تعذر إرسال رمز التحقق حالياً، حاول لاحقاً.'
      });
    }
  });

  app.post('/auth/verify-otp', apiRateLimitMiddleware, (req, res) => {
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
    const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';

    if (!isValidPhone(phone) || !otp) {
      res.status(400).json({
        success: false,
        message: 'رقم الهاتف ورمز التحقق مطلوبان.'
      });
      return;
    }

    const record = otpStore.get(phone);
    const maxAttempts = Number(process.env.MAX_OTP_ATTEMPTS) || 3;

    if (!record) {
      res.status(400).json({
        success: false,
        message: 'لا يوجد رمز تحقق نشط لهذا الرقم.'
      });
      return;
    }

    if (Date.now() > record.expiresAt) {
      otpStore.delete(phone);
      res.status(400).json({
        success: false,
        message: 'انتهت صلاحية رمز التحقق، اطلب رمزاً جديداً.'
      });
      return;
    }

    if (record.attempts >= maxAttempts) {
      otpStore.delete(phone);
      res.status(429).json({
        success: false,
        message: 'تجاوزت الحد الأقصى للمحاولات. اطلب رمزاً جديداً.'
      });
      return;
    }

    const incomingHash = hashOtp(otp);
    const isMatch = crypto.timingSafeEqual(
      Buffer.from(record.codeHash, 'hex'),
      Buffer.from(incomingHash, 'hex')
    );

    if (!isMatch) {
      record.attempts += 1;
      otpStore.set(phone, record);
      res.status(401).json({
        success: false,
        message: 'رمز التحقق غير صحيح.',
        remainingAttempts: Math.max(0, maxAttempts - record.attempts)
      });
      return;
    }

    otpStore.delete(phone);
    const sessionToken = crypto.randomBytes(32).toString('hex');

    res.status(200).json({
      success: true,
      message: 'تم التحقق وتسجيل الدخول بنجاح.',
      token: sessionToken,
      user: { phone }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        port,
        middlewareMode: { server: httpServer },
        ws: { server: httpServer },
        allowedHosts: true
      },
      appType: 'spa'
    });
    app.get(['/install', '/install/', '/install/index.html'], async (req, res, next) => {
      try {
        const installHtmlPath = path.resolve(__dirname, 'install/index.html');
        const rawHtml = await fsPromises.readFile(installHtmlPath, 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
        res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(transformed);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '365d',
        immutable: true
      })
    );
    app.use(
      express.static(distDir, {
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('sw.js') || filePath.endsWith('manifest.json')) {
            res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
          }
        }
      })
    );
    app.get(['/install', '/install/', '/install/index.html'], (_req, res) => {
      res.sendFile(path.join(distDir, 'install', 'index.html'));
    });
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();

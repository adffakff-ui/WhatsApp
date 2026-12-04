export interface SmsBillingTransaction {
  id: string;
  phone: string;
  carrier: string;
  amount: number;
  currency: string;
  code: string;
  status: 'pending' | 'success' | 'failed';
  createdAtMs: number;
  chargedToUser: boolean;
  gateway?: string;
}

export interface SmsWallet {
  balance: number;
  currency: string;
  autoChargeEnabled: boolean;
}

export interface TextBeeConfig {
  apiKey: string;
  deviceId: string;
  enabled: boolean;
}

const STORAGE_WALLET_KEY = 'wasil_sms_wallet_v1';
const STORAGE_TX_KEY = 'wasil_sms_txs_v1';
const STORAGE_TEXTBEE_KEY = 'wasil_textbee_config_v1';

export function getStoredSmsWallet(): SmsWallet {
  try {
    const raw = localStorage.getItem(STORAGE_WALLET_KEY);
    if (raw) {
      return JSON.parse(raw) as SmsWallet;
    }
  } catch {
    // fallback
  }
  return {
    balance: 10.0,
    currency: 'SAR',
    autoChargeEnabled: true
  };
}

export function saveStoredSmsWallet(wallet: SmsWallet): void {
  try {
    localStorage.setItem(STORAGE_WALLET_KEY, JSON.stringify(wallet));
  } catch {
    // ignore
  }
}

export function getStoredTextBeeConfig(): TextBeeConfig {
  try {
    const raw = localStorage.getItem(STORAGE_TEXTBEE_KEY);
    if (raw) {
      return JSON.parse(raw) as TextBeeConfig;
    }
  } catch {
    // fallback
  }
  return {
    apiKey: '',
    deviceId: '',
    enabled: false
  };
}

export function saveStoredTextBeeConfig(config: TextBeeConfig): void {
  try {
    localStorage.setItem(STORAGE_TEXTBEE_KEY, JSON.stringify(config));
  } catch {
    // ignore
  }
}

export function getStoredSmsTransactions(): SmsBillingTransaction[] {
  try {
    const raw = localStorage.getItem(STORAGE_TX_KEY);
    if (raw) {
      return JSON.parse(raw) as SmsBillingTransaction[];
    }
  } catch {
    // fallback
  }
  return [
    {
      id: 'tx_demo_1',
      phone: '+966501234567',
      carrier: 'STC السعودية',
      amount: 1.5,
      currency: 'SAR',
      code: '4829',
      status: 'success',
      createdAtMs: Date.now() - 3600000 * 24,
      chargedToUser: true,
      gateway: 'Alnahlah SMS Gateway'
    },
    {
      id: 'tx_demo_2',
      phone: '+966559876543',
      carrier: 'زين السعودية (Zain)',
      amount: 1.5,
      currency: 'SAR',
      code: '9154',
      status: 'success',
      createdAtMs: Date.now() - 3600000 * 5,
      chargedToUser: true,
      gateway: 'TextBee Gateway'
    }
  ];
}

export function saveStoredSmsTransactions(txs: SmsBillingTransaction[]): void {
  try {
    localStorage.setItem(STORAGE_TX_KEY, JSON.stringify(txs));
  } catch {
    // ignore
  }
}

export async function sendSmsViaTextBee(
  phone: string,
  message: string,
  apiKey: string,
  deviceId: string
): Promise<{ success: boolean; error?: string }> {
  if (!apiKey.trim() || !deviceId.trim()) {
    return { success: false, error: 'مفتاح TextBee API ومعرف الجهاز (Device ID) مطلوبان.' };
  }
  try {
    const response = await fetch('https://api.textbee.dev/api/v1/gateway/send-sms', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey.trim(),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        recipients: [phone],
        message,
        deviceId: deviceId.trim()
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      return { success: false, error: `فشل إرسال SMS عبر TextBee: ${response.status} ${errText}` };
    }

    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'تعذر الاتصال بخدمة TextBee API.'
    };
  }
}

export async function sendSmsViaAlnahlah(
  phone: string,
  message: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const res = await fetch('/api/sms/send-alnahlah', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, message })
    });
    const data = (await res.json()) as { success?: boolean; error?: string };
    if (!res.ok || !data.success) {
      return { success: false, error: data.error || 'فشل إرسال SMS عبر بوابة النحلة.' };
    }
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'تعذر الاتصال بخادم بوابة النحلة.'
    };
  }
}

export async function simulateReverseSmsVerification(
  phone: string,
  carrier: string,
  amount: number,
  currency: string,
  gatewayMode: 'simulation' | 'textbee' | 'alnahlah' = 'simulation'
): Promise<{ success: boolean; code: string; tx: SmsBillingTransaction; gatewayUsed: string }> {
  const code = String(Math.floor(1000 + Math.random() * 9000));
  const message = `رمز التحقق الخاص بك في تطبيق تواصل: ${code}. تُحسب التكلفة كرسالة عكسية.`;

  let gatewayUsed = 'محاكاة البوابة المحلية';

  if (gatewayMode === 'alnahlah') {
    const res = await sendSmsViaAlnahlah(phone, message);
    if (!res.success) {
      throw new Error(res.error || 'فشل إرسال الرسالة عبر بوابة النحلة (Alnahlah SMS).');
    }
    gatewayUsed = 'Alnahlah SMS Gateway';
  } else if (gatewayMode === 'textbee') {
    const tbConfig = getStoredTextBeeConfig();
    if (!tbConfig.apiKey || !tbConfig.deviceId) {
      throw new Error('يرجى إعداد مفتاح TextBee API ومعرف الجهاز أولاً.');
    }
    const res = await sendSmsViaTextBee(phone, message, tbConfig.apiKey, tbConfig.deviceId);
    if (!res.success) {
      throw new Error(res.error || 'فشل إرسال الرسالة عبر بوابة TextBee.');
    }
    gatewayUsed = 'TextBee SMS Gateway';
  }

  const tx: SmsBillingTransaction = {
    id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    phone,
    carrier,
    amount,
    currency,
    code,
    status: 'success',
    createdAtMs: Date.now(),
    chargedToUser: true,
    gateway: gatewayUsed
  };

  const currentTxs = getStoredSmsTransactions();
  saveStoredSmsTransactions([tx, ...currentTxs]);

  const wallet = getStoredSmsWallet();
  wallet.balance = Math.max(0, wallet.balance - amount);
  saveStoredSmsWallet(wallet);

  return { success: true, code, tx, gatewayUsed };
}

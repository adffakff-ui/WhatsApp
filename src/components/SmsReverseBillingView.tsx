import { useState } from 'react';
import {
  Smartphone,
  Send,
  Wallet,
  Receipt,
  CheckCircle2,
  AlertCircle,
  PlusCircle,
  ShieldCheck,
  RefreshCw,
  Phone,
  HelpCircle,
  Globe,
  Key,
  Check
} from 'lucide-react';
import {
  getStoredSmsWallet,
  saveStoredSmsWallet,
  getStoredSmsTransactions,
  saveStoredSmsTransactions,
  getStoredTextBeeConfig,
  saveStoredTextBeeConfig,
  simulateReverseSmsVerification,
  sendSmsViaTextBee,
  type SmsBillingTransaction,
  type SmsWallet,
  type TextBeeConfig
} from '../lib/smsReverseBilling';

interface SmsReverseBillingViewProps {
  onShowToast?: (message: string) => void;
}

export function SmsReverseBillingView({ onShowToast }: SmsReverseBillingViewProps) {
  const [wallet, setWallet] = useState<SmsWallet>(getStoredSmsWallet);
  const [transactions, setTransactions] = useState<SmsBillingTransaction[]>(getStoredSmsTransactions);
  const [textBeeConfig, setTextBeeConfig] = useState<TextBeeConfig>(getStoredTextBeeConfig);
  const [targetPhone, setTargetPhone] = useState('+96650');
  const [selectedCarrier, setSelectedCarrier] = useState('STC السعودية');
  const [gatewayMode, setGatewayMode] = useState<'simulation' | 'alnahlah' | 'textbee'>('alnahlah');
  const [smsCost] = useState(1.5); // 1.50 SAR per reverse SMS
  const [isSending, setIsSending] = useState(false);
  const [isTestingTextBee, setIsTestingTextBee] = useState(false);
  const [activeTab, setActiveTab] = useState<'center' | 'textbee' | 'wallet' | 'history' | 'guide'>('center');
  const [topupAmount, setTopupAmount] = useState('20');
  const [lastSentCode, setLastSentCode] = useState<string | null>(null);

  const handleSendReverseSms = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPhone = targetPhone.trim();
    if (!cleanPhone || cleanPhone.length < 8) {
      onShowToast?.('يرجى إدخال رقم هاتف صحيح مع رمز الدولة.');
      return;
    }

    if (wallet.balance < smsCost) {
      onShowToast?.('رصيد المحفظة غير كافٍ. يرجى شحن الرصيد لتغطية تكلفة الرسالة العكسية.');
      setActiveTab('wallet');
      return;
    }

    setIsSending(true);
    try {
      const res = await simulateReverseSmsVerification(
        cleanPhone,
        selectedCarrier,
        smsCost,
        wallet.currency,
        gatewayMode
      );
      setWallet(getStoredSmsWallet());
      setTransactions(getStoredSmsTransactions());
      setLastSentCode(res.code);
      onShowToast?.(`تم إرسال رمز التحقق العكسي بنجاح عبر (${res.gatewayUsed}) - الرمز: ${res.code}`);
    } catch (err) {
      onShowToast?.(err instanceof Error ? err.message : 'تعذر إرسال الرسالة القصيرة.');
    } finally {
      setIsSending(false);
    }
  };

  const handleTopupWallet = (e: React.FormEvent) => {
    e.preventDefault();
    const val = parseFloat(topupAmount);
    if (!Number.isFinite(val) || val <= 0) {
      onShowToast?.('يرجى إدخال مبلغ شحن صحيح.');
      return;
    }
    const nextWallet = {
      ...wallet,
      balance: wallet.balance + val
    };
    saveStoredSmsWallet(nextWallet);
    setWallet(nextWallet);
    onShowToast?.(`تم شحن المحفظة بنجاح بمبلغ ${val} ${wallet.currency}!`);
  };

  const handleSaveTextBeeConfig = (e: React.FormEvent) => {
    e.preventDefault();
    saveStoredTextBeeConfig(textBeeConfig);
    onShowToast?.('تم حفظ إعدادات ربط بوابة TextBee بنجاح!');
  };

  const handleTestTextBee = async () => {
    if (!textBeeConfig.apiKey.trim() || !textBeeConfig.deviceId.trim()) {
      onShowToast?.('يرجى إدخال مفتاح API ومعرف الجهاز أولاً.');
      return;
    }
    setIsTestingTextBee(true);
    try {
      const res = await sendSmsViaTextBee(
        targetPhone.trim() || '+966500000000',
        'رسالة اختبار الربط من تطبيق تواصل (TextBee Integration Test)',
        textBeeConfig.apiKey,
        textBeeConfig.deviceId
      );
      if (res.success) {
        onShowToast?.('تم اختبار الاتصال بـ TextBee بنجاح وإرسال رسالة الاختبار!');
      } else {
        onShowToast?.(res.error || 'فشل اختبار الاتصال بـ TextBee.');
      }
    } catch (err) {
      onShowToast?.(err instanceof Error ? err.message : 'خطأ أثناء اختبار TextBee.');
    } finally {
      setIsTestingTextBee(false);
    }
  };

  return (
    <div className="flex-1 min-w-0 w-full max-w-full overflow-y-auto bg-[#F0F2F5] dark:bg-[#0B141A] p-3 sm:p-6 space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-[#00A884] to-[#005C4B] rounded-2xl p-5 sm:p-6 text-white shadow-lg flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/15 backdrop-blur-xs text-xs font-medium">
            <ShieldCheck className="w-4 h-4 text-emerald-200" aria-hidden="true" />
            <span>نظام التحقق العكسي وتكامل بوابات SMS (النحلة & TextBee)</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold font-display">
            بوابة إرسال واستقبال رسائل التسجيل والتكلفة العكسية
          </h1>
          <p className="text-xs sm:text-sm text-white/85 max-w-2xl">
            يتيح لك ربط التطبيق ببوابة النحلة (Alnahlah SMS) أو تطبيق TextBee لإرسال رسائل SMS برصيد المستخدم بكل أمان وسلاسة.
          </p>
        </div>

        {/* Quick Wallet Widget in Header */}
        <div className="bg-white/10 dark:bg-black/20 backdrop-blur-md rounded-2xl p-4 border border-white/20 shrink-0 min-w-[200px]">
          <div className="flex items-center justify-between gap-3 text-xs text-white/80 mb-1">
            <span>رصيد المحفظة الحالي</span>
            <Wallet className="w-4 h-4 text-emerald-300" aria-hidden="true" />
          </div>
          <div className="text-2xl font-bold font-mono-code">
            {wallet.balance.toFixed(2)} <span className="text-sm font-normal">{wallet.currency}</span>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('wallet')}
            className="mt-2.5 w-full py-1.5 px-3 rounded-xl bg-white text-[#008069] text-xs font-bold hover:bg-emerald-50 transition-colors cursor-pointer text-center shadow-xs"
          >
            شحن الرصيد الفوري
          </button>
        </div>
      </div>

      {/* Sub-Navigation Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar bg-white dark:bg-[#202C33] p-1.5 rounded-2xl border border-[#E9EDEF] dark:border-[#2A3942] shadow-xs">
        {[
          { id: 'center' as const, label: 'إرسال رمز التحقق العكسي', icon: Send },
          { id: 'textbee' as const, label: 'ربط تطبيق TextBee', icon: Smartphone },
          { id: 'wallet' as const, label: 'محفظة ورصيد المستخدم', icon: Wallet },
          { id: 'history' as const, label: 'سجل العمليات والرسائل', icon: Receipt },
          { id: 'guide' as const, label: 'دليلة التكلفة العكسية', icon: HelpCircle }
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex-1 min-w-[130px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-[var(--wa-accent)] text-white shadow-xs'
                  : 'text-[#54656F] dark:text-[#8696A0] hover:bg-[#F0F2F5] dark:hover:bg-[#111B21]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab 1: Center - Send Reverse SMS */}
      {activeTab === 'center' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white dark:bg-[#202C33] rounded-2xl border border-[#E9EDEF] dark:border-[#2A3942] p-5 sm:p-6 shadow-sm space-y-5">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[var(--wa-accent-soft)] text-[var(--wa-accent-strong)] flex items-center justify-center shrink-0">
                <Smartphone className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-base font-bold text-[#111B21] dark:text-[#E9EDEF]">
                  طلب رمز التحقق عبر الرسائل القصيرة (بوابة النحلة أو TextBee)
                </h2>
                <p className="text-xs text-[#54656F] dark:text-[#8696A0]">
                  اختر بوابة الإرسال مع خصم التكلفة العكسية من محفظة المستخدم.
                </p>
              </div>
            </div>

            <form onSubmit={handleSendReverseSms} className="space-y-4 pt-2">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#111B21] dark:text-[#E9EDEF]">
                  بوابة إرسال الرسائل (SMS Gateway)
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'alnahlah' as const, label: 'بوابة النحلة (Alnahlah)' },
                    { id: 'textbee' as const, label: 'تطبيق TextBee' },
                    { id: 'simulation' as const, label: 'محاكاة محلية' }
                  ].map((gw) => (
                    <button
                      key={gw.id}
                      type="button"
                      onClick={() => setGatewayMode(gw.id)}
                      className={`py-2 px-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer text-center ${
                        gatewayMode === gw.id
                          ? 'border-[var(--wa-accent)] bg-[var(--wa-accent-soft)] text-[var(--wa-accent-strong)]'
                          : 'border-[#E9EDEF] dark:border-[#2A3942] text-[#54656F] dark:text-[#AEBAC1]'
                      }`}
                    >
                      {gw.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#111B21] dark:text-[#E9EDEF]">
                  رقم الهاتف المستهدف (E.164)
                </label>
                <div className="flex items-center bg-[#F0F2F5] dark:bg-[#111B21] rounded-xl border border-[#D1D7DB] dark:border-[#374248] px-3 h-12">
                  <Phone className="w-4 h-4 text-[#54656F] dark:text-[#8696A0] ml-2 shrink-0" aria-hidden="true" />
                  <input
                    type="tel"
                    dir="ltr"
                    value={targetPhone}
                    onChange={(e) => setTargetPhone(e.target.value)}
                    placeholder="+966500000000"
                    className="w-full bg-transparent text-sm text-[#111B21] dark:text-[#E9EDEF] focus:outline-none font-mono-code text-right"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#111B21] dark:text-[#E9EDEF]">
                  المشغل الخلوي (مزود الخدمة)
                </label>
                <select
                  value={selectedCarrier}
                  onChange={(e) => setSelectedCarrier(e.target.value)}
                  className="w-full bg-[#F0F2F5] dark:bg-[#111B21] rounded-xl border border-[#D1D7DB] dark:border-[#374248] px-3 h-12 text-sm text-[#111B21] dark:text-[#E9EDEF] focus:outline-none cursor-pointer"
                >
                  <option value="STC السعودية">STC السعودية (مفوتر / سوا)</option>
                  <option value="زين السعودية (Zain)">زين السعودية (Zain)</option>
                  <option value="موبايلي (Mobily)">موبايلي (Mobily)</option>
                  <option value="فودافون مصر (Vodafone)">فودافون مصر (Vodafone)</option>
                  <option value="أورنج مصر (Orange)">أورنج مصر (Orange)</option>
                  <option value="اتصالات إي آند (e&)">اتصالات إي آند (e&)</option>
                </select>
              </div>

              <div className="p-4 rounded-xl bg-[#F8FAFB] dark:bg-[#111B21] border border-[#E9EDEF] dark:border-[#2A3942] flex items-center justify-between text-xs">
                <div className="space-y-0.5">
                  <span className="font-bold text-[#111B21] dark:text-[#E9EDEF]">التكلفة العكسية للمستخدم:</span>
                  <p className="text-[#54656F] dark:text-[#8696A0]">تُخصم من محفظتك المعتمدة فوراً</p>
                </div>
                <span className="text-base font-bold font-mono-code text-[var(--wa-accent-strong)]">
                  {smsCost} {wallet.currency}
                </span>
              </div>

              <button
                type="submit"
                disabled={isSending}
                className="w-full py-3.5 px-4 rounded-xl bg-[var(--wa-accent)] text-white text-sm font-bold hover:brightness-95 transition-colors cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2 shadow-sm"
              >
                {isSending ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>جاري إرسال الرسالة عبر البوابة والخصم...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" aria-hidden="true" />
                    <span>إرسال رمز التحقق العكسي (عبر {gatewayMode === 'alnahlah' ? 'بوابة النحلة' : gatewayMode === 'textbee' ? 'TextBee' : 'محاكاة'})</span>
                  </>
                )}
              </button>
            </form>
          </div>

          {/* Sidebar Status / Last Sent Code */}
          <div className="space-y-4">
            <div className="bg-white dark:bg-[#202C33] rounded-2xl border border-[#E9EDEF] dark:border-[#2A3942] p-5 shadow-sm space-y-4">
              <h3 className="text-sm font-bold text-[#111B21] dark:text-[#E9EDEF] flex items-center gap-2">
                <Globe className="w-4 h-4 text-[var(--wa-accent)]" aria-hidden="true" />
                <span>حالة بوابات SMS والاتصال</span>
              </h3>
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between p-2.5 rounded-xl bg-[#F0F2F5] dark:bg-[#111B21]">
                  <span className="text-[#54656F] dark:text-[#8696A0]">البوابة المختارة:</span>
                  <span className="font-bold text-emerald-600 dark:text-emerald-400">
                    {gatewayMode === 'alnahlah' ? 'بوابة النحلة (Alnahlah)' : gatewayMode === 'textbee' ? 'TextBee SMS' : 'محاكاة محلية'}
                  </span>
                </div>
                <div className="flex items-center justify-between p-2.5 rounded-xl bg-[#F0F2F5] dark:bg-[#111B21]">
                  <span className="text-[#54656F] dark:text-[#8696A0]">الرصيد المتاح:</span>
                  <span className="font-bold font-mono-code text-[var(--wa-accent)]">
                    {wallet.balance.toFixed(2)} {wallet.currency}
                  </span>
                </div>
              </div>

              {lastSentCode && (
                <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-center space-y-1">
                  <span className="text-[11px] font-bold text-emerald-800 dark:text-emerald-200">
                    آخر رمز تم إرساله:
                  </span>
                  <div className="text-2xl font-extrabold font-mono-code text-emerald-700 dark:text-emerald-300 tracking-widest">
                    {lastSentCode}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: TextBee Integration Setup */}
      {activeTab === 'textbee' && (
        <div className="bg-white dark:bg-[#202C33] rounded-2xl border border-[#E9EDEF] dark:border-[#2A3942] p-6 shadow-sm max-w-2xl mx-auto space-y-6">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-[var(--wa-accent-soft)] text-[var(--wa-accent-strong)] flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#111B21] dark:text-[#E9EDEF]">
                إعدادات ربط تطبيق وبوابة TextBee (SMS Gateway)
              </h2>
              <p className="text-xs text-[#54656F] dark:text-[#8696A0]">
                أدخل مفتاح TextBee API ومعرف الجهاز الخاص بك (Device ID) لإرسال رسائل SMS حقيقية عبر هاتفك الأندرويد.
              </p>
            </div>
          </div>

          <form onSubmit={handleSaveTextBeeConfig} className="space-y-4">
            <div className="p-4 rounded-xl bg-[#F8FAFB] dark:bg-[#111B21] border border-[#E9EDEF] dark:border-[#2A3942] flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-[#111B21] dark:text-[#E9EDEF]">
                  تفعيل بوابة TextBee للإرسال الفعلي
                </p>
                <p className="text-[11px] text-[#54656F] dark:text-[#8696A0]">
                  عند التفعيل، سيتم إرسال رموز التحقق عبر API الخاص بـ TextBee عند اختيارك له.
                </p>
              </div>
              <input
                type="checkbox"
                checked={textBeeConfig.enabled}
                onChange={(e) => setTextBeeConfig({ ...textBeeConfig, enabled: e.target.checked })}
                className="w-5 h-5 accent-[var(--wa-accent)] cursor-pointer"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[#111B21] dark:text-[#E9EDEF]">
                مفتاح TextBee API Key
              </label>
              <div className="flex items-center bg-[#F0F2F5] dark:bg-[#111B21] rounded-xl border border-[#D1D7DB] dark:border-[#374248] px-3 h-12">
                <Key className="w-4 h-4 text-[#54656F] dark:text-[#8696A0] ml-2 shrink-0" aria-hidden="true" />
                <input
                  type="password"
                  dir="ltr"
                  value={textBeeConfig.apiKey}
                  onChange={(e) => setTextBeeConfig({ ...textBeeConfig, apiKey: e.target.value })}
                  placeholder="أدخل مفتاح API الخاص بك من textbee.dev"
                  className="w-full bg-transparent text-sm text-[#111B21] dark:text-[#E9EDEF] focus:outline-none font-mono-code text-right"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[#111B21] dark:text-[#E9EDEF]">
                معرف الجهاز (Device ID)
              </label>
              <input
                type="text"
                dir="ltr"
                value={textBeeConfig.deviceId}
                onChange={(e) => setTextBeeConfig({ ...textBeeConfig, deviceId: e.target.value })}
                placeholder="أدخل Device ID لجهاز الأندرويد المرتبط بـ TextBee"
                className="w-full bg-[#F0F2F5] dark:bg-[#111B21] rounded-xl border border-[#D1D7DB] dark:border-[#374248] px-3 h-12 text-sm text-[#111B21] dark:text-[#E9EDEF] focus:outline-none font-mono-code text-right"
              />
            </div>

            <div className="flex items-center gap-3 pt-2">
              <button
                type="submit"
                className="flex-1 py-3 px-4 rounded-xl bg-[var(--wa-accent)] text-white text-xs font-bold hover:brightness-95 transition-colors cursor-pointer shadow-sm"
              >
                حفظ إعدادات TextBee
              </button>
              <button
                type="button"
                disabled={isTestingTextBee}
                onClick={() => void handleTestTextBee()}
                className="py-3 px-4 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] text-[#111B21] dark:text-[#E9EDEF] text-xs font-bold hover:bg-[#E9EDEF] transition-colors cursor-pointer disabled:opacity-50"
              >
                {isTestingTextBee ? 'جاري الاختبار...' : 'اختبار الاتصال'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Tab 3: Wallet & Topup */}
      {activeTab === 'wallet' && (
        <div className="bg-white dark:bg-[#202C33] rounded-2xl border border-[#E9EDEF] dark:border-[#2A3942] p-6 shadow-sm max-w-2xl mx-auto space-y-6">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-[var(--wa-accent-soft)] text-[var(--wa-accent-strong)] flex items-center justify-center shrink-0">
              <Wallet className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#111B21] dark:text-[#E9EDEF]">
                شحن محفظة الرسائل القصيرة العكسية
              </h2>
              <p className="text-xs text-[#54656F] dark:text-[#8696A0]">
                أضف رصيداً لمحفظتك لتغطية تكاليف التحقق الفوري وإرسال الرسائل.
              </p>
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-[#F8FAFB] dark:bg-[#111B21] border border-[#E9EDEF] dark:border-[#2A3942] flex items-center justify-between">
            <div>
              <span className="text-xs text-[#54656F] dark:text-[#8696A0]">الرصيد الحالي بالمحفظة:</span>
              <div className="text-3xl font-extrabold font-mono-code text-[#111B21] dark:text-[#E9EDEF] mt-1">
                {wallet.balance.toFixed(2)} <span className="text-base font-normal">{wallet.currency}</span>
              </div>
            </div>
            <div className="w-12 h-12 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
            </div>
          </div>

          <form onSubmit={handleTopupWallet} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[#111B21] dark:text-[#E9EDEF]">
                اختر أو أدخل مبلغ الشحن ({wallet.currency})
              </label>
              <div className="grid grid-cols-4 gap-2 mb-2">
                {['10', '20', '50', '100'].map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setTopupAmount(amt)}
                    className={`py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                      topupAmount === amt
                        ? 'border-[var(--wa-accent)] bg-[var(--wa-accent-soft)] text-[var(--wa-accent-strong)]'
                        : 'border-[#E9EDEF] dark:border-[#2A3942] text-[#54656F] dark:text-[#AEBAC1]'
                    }`}
                  >
                    {amt} {wallet.currency}
                  </button>
                ))}
              </div>
              <input
                type="number"
                min="1"
                step="1"
                value={topupAmount}
                onChange={(e) => setTopupAmount(e.target.value)}
                className="w-full bg-[#F0F2F5] dark:bg-[#111B21] rounded-xl border border-[#D1D7DB] dark:border-[#374248] px-3 h-12 text-sm text-[#111B21] dark:text-[#E9EDEF] focus:outline-none font-mono-code"
              />
            </div>

            <button
              type="submit"
              className="w-full py-3.5 px-4 rounded-xl bg-[var(--wa-accent)] text-white text-sm font-bold hover:brightness-95 transition-colors cursor-pointer flex items-center justify-center gap-2 shadow-sm"
            >
              <PlusCircle className="w-4 h-4" aria-hidden="true" />
              <span>تأكيد شحن الرصيد الفوري</span>
            </button>
          </form>
        </div>
      )}

      {/* Tab 4: History */}
      {activeTab === 'history' && (
        <div className="bg-white dark:bg-[#202C33] rounded-2xl border border-[#E9EDEF] dark:border-[#2A3942] p-5 sm:p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#111B21] dark:text-[#E9EDEF] flex items-center gap-2">
              <Receipt className="w-4 h-4 text-[var(--wa-accent)]" aria-hidden="true" />
              <span>سجل رسائل التحقق والخصومات</span>
            </h2>
            <span className="text-xs text-[#54656F] dark:text-[#8696A0]">
              إجمالي المعاملات: {transactions.length}
            </span>
          </div>

          {transactions.length === 0 ? (
            <p className="text-xs text-center text-[#667781] dark:text-[#8696A0] py-12">
              لا توجد عمليات سابقة مسجلة.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E9EDEF] dark:border-[#2A3942] text-[#54656F] dark:text-[#8696A0]">
                    <th className="py-3 px-3">معرف العملية</th>
                    <th className="py-3 px-3">رقم المستلم</th>
                    <th className="py-3 px-3">بوابة الإرسال</th>
                    <th className="py-3 px-3">رمز التحقق</th>
                    <th className="py-3 px-3">التكلفة والخصم</th>
                    <th className="py-3 px-3">الحالة</th>
                    <th className="py-3 px-3">التاريخ والوقت</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0F2F5] dark:divide-[#2A3942] text-[#111B21] dark:text-[#E9EDEF]">
                  {transactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-[#F8FAFB] dark:hover:bg-[#182229]">
                      <td className="py-3 px-3 font-mono-code text-[11px] text-[#54656F] dark:text-[#8696A0]">
                        {tx.id}
                      </td>
                      <td className="py-3 px-3 font-mono-code font-bold" dir="ltr">
                        {tx.phone}
                      </td>
                      <td className="py-3 px-3 font-semibold text-[var(--wa-accent-strong)]">
                        {tx.gateway || 'Alnahlah SMS Gateway'}
                      </td>
                      <td className="py-3 px-3 font-mono-code font-bold text-[var(--wa-accent-strong)]">
                        {tx.code}
                      </td>
                      <td className="py-3 px-3 font-mono-code font-bold">
                        {tx.amount} {tx.currency}
                      </td>
                      <td className="py-3 px-3">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-semibold text-[10px]">
                          <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                          ناجح
                        </span>
                      </td>
                      <td className="py-3 px-3 text-[#54656F] dark:text-[#8696A0] font-mono-code">
                        {new Date(tx.createdAtMs).toLocaleString('ar-SA')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 5: Guide */}
      {activeTab === 'guide' && (
        <div className="bg-white dark:bg-[#202C33] rounded-2xl border border-[#E9EDEF] dark:border-[#2A3942] p-6 shadow-sm max-w-3xl mx-auto space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-[var(--wa-accent-soft)] text-[var(--wa-accent-strong)] flex items-center justify-center shrink-0">
              <HelpCircle className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#111B21] dark:text-[#E9EDEF]">
                دليل بوابات النحلة (Alnahlah SMS) و TextBee
              </h2>
              <p className="text-xs text-[#54656F] dark:text-[#8696A0]">
                كيفية استخدام متغيرات البيئة المتكاملة لإرسال رسائل التحقق القصيرة.
              </p>
            </div>
          </div>

          <div className="space-y-4 text-xs text-[#54656F] dark:text-[#8696A0] leading-relaxed">
            <div className="p-4 rounded-xl bg-[#F8FAFB] dark:bg-[#111B21] border border-[#E9EDEF] dark:border-[#2A3942] space-y-2">
              <h3 className="font-bold text-[#111B21] dark:text-[#E9EDEF] text-sm">
                ١. إعدادات متغيرات البيئة (Alnahlah SMS)
              </h3>
              <p>
                يقوم الخادم الخلفي بقراءة المتغيرات التالية تلقائياً لتوجيه رسائل SMS إلى بوابة النحلة (ALNAHLAH_API_URL, ALNAHLAH_API_KEY, ALNAHLAH_SENDER_ID).
              </p>
            </div>

            <div className="p-4 rounded-xl bg-[#F8FAFB] dark:bg-[#111B21] border border-[#E9EDEF] dark:border-[#2A3942] space-y-2">
              <h3 className="font-bold text-[#111B21] dark:text-[#E9EDEF] text-sm">
                ٢. سياسة التكلفة العكسية (Reverse Billing)
              </h3>
              <p>
                يتم خصم قيمة الرسالة تلقائياً من محفظة المستخدم مع ضمان نجاح إرسال رمز التحقق (OTP) خلال {300} ثانية وصلاحية المحاولات.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

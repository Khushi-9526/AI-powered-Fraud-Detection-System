import React, { useState, useEffect } from 'react';
import {
  ShieldCheck,
  User,
  ArrowRight,
  ShieldAlert,
  CheckCircle2,
  Lock,
  Smartphone,
  RefreshCw,
  KeyRound,
  ArrowLeft,
  AlertCircle,
  UserPlus,
  Copy,
  Check
} from 'lucide-react';
import {
  AuthSession,
  EnrollmentResult,
  bootstrapAdminAccount,
  checkBootstrapStatus,
  generateTotpForSecret,
  loginAccount,
  registerCardholderAccount
} from '../../services/authClient';

interface Props {
  onLogin: (session: AuthSession) => void;
}

export const LoginPortal: React.FC<Props> = ({ onLogin }) => {
  const [selectedPortal, setSelectedPortal] = useState<'ADMIN' | 'USER'>('USER');
  const [mode, setMode] = useState<'SIGN_IN' | 'ENROLL'>('SIGN_IN');
  const [loginStep, setLoginStep] = useState<'CREDENTIALS' | 'OTP'>('CREDENTIALS');

  // Bootstrap status for one-time Admin claim
  const [adminInitialized, setAdminInitialized] = useState<boolean>(false);
  const [statusLoading, setStatusLoading] = useState<boolean>(true);

  // Sign-in form state (no hardcoded passwords)
  const [identifierInput, setIdentifierInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');

  // Enrollment / First-run setup form state
  const [enrollUsername, setEnrollUsername] = useState('');
  const [enrollFullName, setEnrollFullName] = useState('');
  const [enrollAccountNumber, setEnrollAccountNumber] = useState('');
  const [enrollPassword, setEnrollPassword] = useState('');
  const [enrolledProfile, setEnrolledProfile] = useState<EnrollmentResult | null>(null);
  const [liveEnrolledTotp, setLiveEnrolledTotp] = useState<string>('');
  const [copiedSecret, setCopiedSecret] = useState<boolean>(false);

  // TOTP step state (no hardcoded bypass code)
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [otpTimer, setOtpTimer] = useState<number>(30 - (Math.floor(Date.now() / 1000) % 30));
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    checkBootstrapStatus().then(status => {
      if (!active) return;
      setAdminInitialized(status.adminInitialized);
      setStatusLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  // Live 30-second RFC 6238 countdown & code calculation ONLY for the user's just-enrolled personal secret
  useEffect(() => {
    const updateClock = async () => {
      const remaining = 30 - (Math.floor(Date.now() / 1000) % 30);
      setOtpTimer(remaining);
      if (enrolledProfile?.totpSecret) {
        try {
          const code = await generateTotpForSecret(enrolledProfile.totpSecret);
          setLiveEnrolledTotp(code);
        } catch {
          setLiveEnrolledTotp('');
        }
      }
    };

    updateClock();
    const interval = setInterval(updateClock, 1000);
    return () => clearInterval(interval);
  }, [enrolledProfile]);

  const handlePortalSwitch = (portal: 'ADMIN' | 'USER') => {
    setSelectedPortal(portal);
    setFormError(null);
    setLoginStep('CREDENTIALS');
    setEnrolledProfile(null);
    if (portal === 'ADMIN' && !adminInitialized) {
      setMode('ENROLL');
    } else {
      setMode('SIGN_IN');
    }
  };

  const handleEnrollSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setIsSubmitting(true);

    try {
      let result: EnrollmentResult;
      if (selectedPortal === 'ADMIN') {
        result = await bootstrapAdminAccount(enrollUsername, enrollFullName, enrollPassword);
        setAdminInitialized(true);
      } else {
        result = await registerCardholderAccount(
          enrollUsername,
          enrollFullName,
          enrollAccountNumber,
          enrollPassword
        );
      }

      setEnrolledProfile(result);
      setIdentifierInput(result.username);
      setPasswordInput(enrollPassword);
      setEnrollPassword('');
    } catch (err: any) {
      setFormError(err?.message || 'Account enrollment failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleProceedToOtp = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!identifierInput.trim() || !passwordInput) {
      setFormError('Please enter both your account identifier and password.');
      return;
    }
    setOtpDigits(['', '', '', '', '', '']);
    setLoginStep('OTP');
  };

  const handleOtpChange = (index: number, value: string) => {
    const numeric = value.replace(/\D/g, '');
    if (numeric.length > 1) {
      const chars = numeric.slice(0, 6).split('');
      const updated = [...otpDigits];
      chars.forEach((c, offset) => {
        if (index + offset < 6) updated[index + offset] = c;
      });
      setOtpDigits(updated);
      setFormError(null);
      const nextIdx = Math.min(5, index + chars.length);
      document.getElementById(`otp-input-${nextIdx}`)?.focus();
      return;
    }

    const newDigits = [...otpDigits];
    newDigits[index] = numeric;
    setOtpDigits(newDigits);
    setFormError(null);

    if (numeric && index < 5) {
      document.getElementById(`otp-input-${index + 1}`)?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !otpDigits[index] && index > 0) {
      document.getElementById(`otp-input-${index - 1}`)?.focus();
    }
  };

  const handleVerifyOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const enteredCode = otpDigits.join('');

    if (!/^\d{6}$/.test(enteredCode)) {
      setFormError('Please enter all 6 numeric digits from your personal Google Authenticator.');
      return;
    }

    setIsSubmitting(true);
    setFormError(null);
    try {
      const session = await loginAccount(identifierInput, passwordInput, enteredCode, selectedPortal);
      setPasswordInput('');
      setEnrolledProfile(null);
      onLogin(session);
    } catch (err: any) {
      setFormError(err?.message || 'Authentication failed. Check your credentials and TOTP code.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopySecret = async () => {
    if (!enrolledProfile?.totpSecret) return;
    try {
      await navigator.clipboard.writeText(enrolledProfile.totpSecret);
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2000);
    } catch {
      // Ignore clipboard permission errors in restricted iframes
    }
  };

  const handleContinueAfterEnrollment = () => {
    setMode('SIGN_IN');
    setLoginStep('OTP');
    setOtpDigits(['', '', '', '', '', '']);
    setFormError(null);
  };

  const isAdmin = selectedPortal === 'ADMIN';

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col justify-between selection:bg-teal-500 selection:text-white transition-all">
      {/* Top Navigation Bar */}
      <header className="bg-white border-b border-slate-200/80 px-4 sm:px-6 py-2.5 shadow-xs shrink-0">
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 rounded-xl bg-gradient-to-tr from-teal-600 to-cyan-600 text-white shadow-xs flex items-center justify-center font-bold">
              <ShieldAlert className="w-4 h-4 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-sm sm:text-base tracking-tight text-slate-900">
                  AI-POWERED <span className="text-teal-600">FRAUD DETECTION SYSTEM</span>
                </span>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-teal-600 animate-pulse" />
                  <span>Active Shield</span>
                </span>
              </div>
              <p className="text-xs text-slate-600 hidden sm:block font-medium">
                Enterprise Anomaly Detection & Financial Protection · Multi-Vector Security Gateway
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full shadow-xs">
              <Lock className="w-3.5 h-3.5 text-emerald-600" />
              <span>JWT + Per-User TOTP Enforced</span>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="max-w-3xl mx-auto w-full px-4 py-4 sm:py-6 flex-1 flex flex-col justify-center items-center">
        {loginStep === 'CREDENTIALS' ? (
          <div className="w-full flex flex-col items-center">
            <div className="text-center max-w-lg mx-auto mb-4 space-y-1">
              <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900">
                Access Verification Gateway
              </h1>
              <p className="text-xs text-slate-600 font-medium">
                Sign in with verified account credentials and your personal Google Authenticator 2FA token.
              </p>

              {/* Portal Selector Tabs */}
              <div className="inline-flex p-1 bg-slate-100 rounded-xl mt-2 border border-slate-200 shadow-xs">
                <button
                  type="button"
                  onClick={() => handlePortalSwitch('USER')}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 ${
                    !isAdmin
                      ? 'bg-white text-teal-700 shadow-xs font-bold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <User className="w-3.5 h-3.5" />
                  <span>User Banking Portal</span>
                </button>

                <button
                  type="button"
                  onClick={() => handlePortalSwitch('ADMIN')}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 ${
                    isAdmin
                      ? 'bg-white text-cyan-700 shadow-xs font-bold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Admin Security Portal</span>
                </button>
              </div>
            </div>

            <div className="max-w-md w-full">
              <div
                className={`p-5 rounded-2xl border bg-white shadow-xl transition-all space-y-3.5 ${
                  isAdmin
                    ? 'border-cyan-500/80 shadow-cyan-500/5 ring-1 ring-cyan-500/20'
                    : 'border-teal-500/80 shadow-teal-500/5 ring-1 ring-teal-500/20'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div
                      className={`p-1.5 rounded-lg border ${
                        isAdmin
                          ? 'bg-cyan-50 border-cyan-100 text-cyan-700'
                          : 'bg-teal-50 border-teal-100 text-teal-700'
                      }`}
                    >
                      {isAdmin ? <ShieldCheck className="w-4 h-4" /> : <User className="w-4 h-4" />}
                    </div>
                    <div>
                      <h3 className="text-sm sm:text-base font-bold text-slate-900 leading-tight">
                        {isAdmin ? 'Admin Security Console' : 'Client Financial Account'}
                      </h3>
                      <p className="text-xs text-slate-600 font-medium">
                        {mode === 'ENROLL'
                          ? isAdmin
                            ? 'One-time first-run administrator provisioning.'
                            : 'Create a cardholder account with personal TOTP 2FA.'
                          : 'Verified credentials and personal authenticator required.'}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full border shrink-0 ${
                      isAdmin
                        ? 'bg-cyan-50 text-cyan-700 border-cyan-200'
                        : 'bg-teal-50 text-teal-700 border-teal-200'
                    }`}
                  >
                    {isAdmin ? 'ROLE_ADMIN' : 'ROLE_USER'}
                  </span>
                </div>

                {/* Mode Switcher: Sign In vs Enroll / First-Run Setup */}
                {!enrolledProfile && (
                  <div className="flex gap-1.5 p-1 bg-slate-50 rounded-lg border border-slate-200 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setMode('SIGN_IN');
                        setFormError(null);
                      }}
                      className={`flex-1 py-1.5 rounded-md font-semibold transition-all ${
                        mode === 'SIGN_IN'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Sign In
                    </button>
                    {(!isAdmin || (!statusLoading && !adminInitialized)) && (
                      <button
                        type="button"
                        onClick={() => {
                          setMode('ENROLL');
                          setFormError(null);
                        }}
                        className={`flex-1 py-1.5 rounded-md font-semibold transition-all flex items-center justify-center gap-1 ${
                          mode === 'ENROLL'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>{isAdmin ? 'Initial Admin Setup' : 'Register Account'}</span>
                      </button>
                    )}
                  </div>
                )}

                {formError && (
                  <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2 font-medium">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{formError}</span>
                  </div>
                )}

                {/* One-time TOTP Enrollment Confirmation Card */}
                {enrolledProfile ? (
                  <div className="space-y-3">
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
                      <div className="flex items-center gap-1.5 text-emerald-800 font-bold text-xs">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        <span>Personal TOTP Secret Provisioned</span>
                      </div>
                      <p className="text-[11px] text-emerald-900/90 leading-relaxed">
                        Your account &amp; hashed password for <strong>{enrolledProfile.username}</strong>{' '}
                        are now saved securely on the server. Add this unique Base32 key to{' '}
                        <strong>Google Authenticator</strong> (or copy it safely) so you can enter your
                        6-digit code whenever you sign in again.
                      </p>
                      <div className="flex items-center justify-between gap-2 bg-white border border-emerald-200 rounded-lg px-2.5 py-2">
                        <code className="text-[11px] font-mono font-bold text-slate-900 break-all">
                          {enrolledProfile.totpSecret}
                        </code>
                        <button
                          type="button"
                          onClick={handleCopySecret}
                          className="p-1.5 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-700 shrink-0"
                          title="Copy Base32 secret"
                        >
                          {copiedSecret ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                      {liveEnrolledTotp && (
                        <div className="flex items-center justify-between text-[11px] bg-white/80 rounded-lg px-2.5 py-1.5 border border-emerald-100">
                          <span className="text-slate-600 font-medium">
                            Current Personal 2FA Code ({otpTimer}s):
                          </span>
                          <span className="font-mono font-extrabold text-teal-700 tracking-widest text-xs">
                            {liveEnrolledTotp}
                          </span>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={handleContinueAfterEnrollment}
                      className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-teal-600 to-cyan-600 hover:from-teal-700 hover:to-cyan-700 text-white font-semibold text-xs transition-all flex items-center justify-center gap-1.5 shadow-xs"
                    >
                      <span>Proceed to 2FA Verification</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : mode === 'ENROLL' ? (
                  /* Registration / One-time Admin Claim Form */
                  <form onSubmit={handleEnrollSubmit} className="space-y-2.5">
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-slate-700 block">
                        {isAdmin ? 'Administrator Username' : 'Username'}
                      </label>
                      <input
                        type="text"
                        required
                        minLength={3}
                        value={enrollUsername}
                        onChange={e => setEnrollUsername(e.target.value)}
                        placeholder={isAdmin ? 'e.g. sec.admin' : 'e.g. alex.wright'}
                        className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-500 focus:bg-white"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-slate-700 block">Full Name</label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        value={enrollFullName}
                        onChange={e => setEnrollFullName(e.target.value)}
                        placeholder={isAdmin ? 'e.g. Sarah Vance' : 'e.g. Alexander Wright'}
                        className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-500 focus:bg-white"
                      />
                    </div>

                    {!isAdmin && (
                      <div className="space-y-1">
                        <label className="text-[11px] font-semibold text-slate-700 block">
                          Account Number (Optional — auto-assigned if blank)
                        </label>
                        <input
                          type="text"
                          value={enrollAccountNumber}
                          onChange={e => setEnrollAccountNumber(e.target.value)}
                          placeholder="e.g. 4829-9021-3310"
                          className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-500 focus:bg-white"
                        />
                      </div>
                    )}

                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-slate-700 block">
                        Password ({isAdmin ? 'min 10 chars' : 'min 8 chars'})
                      </label>
                      <input
                        type="password"
                        required
                        minLength={isAdmin ? 10 : 8}
                        value={enrollPassword}
                        onChange={e => setEnrollPassword(e.target.value)}
                        placeholder="Choose a strong password"
                        className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-500 focus:bg-white"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full mt-1 py-2.5 px-3 rounded-xl bg-gradient-to-r from-teal-600 to-cyan-600 hover:from-teal-700 hover:to-cyan-700 text-white font-semibold text-xs transition-all flex items-center justify-center gap-1.5 shadow-xs disabled:opacity-50"
                    >
                      <span>
                        {isSubmitting
                          ? 'Provisioning Account...'
                          : isAdmin
                          ? 'Claim First-Run Admin Account'
                          : 'Create Account & Generate TOTP Secret'}
                      </span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </form>
                ) : (
                  /* Sign-In Credentials Form */
                  <form onSubmit={handleProceedToOtp} className="space-y-2.5">
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-slate-700 block">
                        {isAdmin ? 'Security Officer Username' : 'Username or Account Number'}
                      </label>
                      <input
                        type="text"
                        required
                        value={identifierInput}
                        onChange={e => setIdentifierInput(e.target.value)}
                        placeholder={isAdmin ? 'Enter registered admin username' : 'Enter username or account number'}
                        className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-500 focus:bg-white font-medium"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-slate-700 block">Password</label>
                      <input
                        type="password"
                        required
                        value={passwordInput}
                        onChange={e => setPasswordInput(e.target.value)}
                        placeholder="Enter your account password"
                        className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-500 focus:bg-white"
                      />
                    </div>

                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-600 leading-relaxed">
                      Server-side role verification is enforced on every login. Submitting credentials on
                      the Admin portal never elevates a standard user account.
                    </div>

                    <button
                      type="submit"
                      className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-teal-600 to-cyan-600 hover:from-teal-700 hover:to-cyan-700 text-white font-semibold text-xs transition-all flex items-center justify-center gap-1.5 shadow-xs"
                    >
                      <span>Continue to Google Authenticator</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </form>
                )}
              </div>
            </div>
          </div>
        ) : (
          /* STEP 2: PER-USER GOOGLE AUTHENTICATOR TOTP SCREEN */
          <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <button
                type="button"
                onClick={() => {
                  setLoginStep('CREDENTIALS');
                  setFormError(null);
                }}
                className="text-xs text-slate-600 hover:text-slate-900 flex items-center gap-1 transition-colors font-semibold"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
              <div className="flex items-center gap-1 text-[11px] font-mono text-teal-700 bg-teal-50 px-2.5 py-0.5 rounded-full border border-teal-200 font-semibold">
                <Smartphone className="w-3 h-3 text-teal-600" />
                <span>Per-User TOTP</span>
              </div>
            </div>

            <div className="text-center space-y-1">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-teal-500 to-cyan-500 text-white flex items-center justify-center mx-auto shadow-xs">
                <KeyRound className="w-5 h-5" />
              </div>
              <h2 className="text-lg font-bold text-slate-900">Two-Factor Authentication</h2>
              <p className="text-xs text-slate-600 font-medium">
                Enter the 6-digit Google Authenticator code for{' '}
                <span className="text-slate-900 font-bold">{identifierInput}</span>.
              </p>
            </div>

            <form onSubmit={handleVerifyOtp} className="space-y-3.5">
              <div>
                <label className="text-xs font-bold text-slate-700 block text-center mb-2">
                  6-Digit Authenticator Code
                </label>
                <div className="flex justify-center gap-1.5 sm:gap-2">
                  {otpDigits.map((digit, index) => (
                    <input
                      key={index}
                      id={`otp-input-${index}`}
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={digit}
                      onChange={e => handleOtpChange(index, e.target.value)}
                      onKeyDown={e => handleOtpKeyDown(index, e)}
                      className="w-9 h-11 sm:w-10 sm:h-12 text-center text-lg font-bold font-mono bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-teal-500 focus:bg-white focus:ring-2 focus:ring-teal-500/20 transition-all shadow-xs"
                      autoFocus={index === 0}
                    />
                  ))}
                </div>

                {formError && (
                  <p className="text-xs text-rose-600 text-center mt-2 flex items-center justify-center gap-1 font-medium">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{formError}</span>
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between text-xs px-1 text-slate-700 font-medium">
                <div className="flex items-center gap-1 text-xs">
                  <RefreshCw className="w-3.5 h-3.5 text-teal-600" />
                  <span>
                    Step rotates in: <strong className="font-mono text-slate-900 font-bold">{otpTimer}s</strong>
                  </span>
                </div>
                {enrolledProfile && liveEnrolledTotp && (
                  <span className="text-[11px] font-mono text-teal-700 font-bold">
                    Enrolled Code: {liveEnrolledTotp}
                  </span>
                )}
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-teal-600 to-cyan-600 hover:from-teal-700 hover:to-cyan-700 text-white font-semibold text-xs transition-all flex items-center justify-center gap-1.5 shadow-xs disabled:opacity-50"
              >
                {isSubmitting ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Verifying Credentials & TOTP...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Verify & Sign In to {isAdmin ? 'Admin Console' : 'Banking Portal'}</span>
                  </>
                )}
              </button>
            </form>

            <div className="pt-1 text-center text-xs text-slate-600 font-medium">
              <span>Protected by Per-User Time-based One-Time Password (RFC 6238)</span>
            </div>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="bg-white border-t border-slate-200/80 px-4 sm:px-6 py-2.5 text-xs text-slate-600 shrink-0 font-medium">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-1.5 text-center sm:text-left">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-slate-800">AI-powered Fraud Detection System</span>
            <span>·</span>
            <span className="text-teal-700 font-semibold">Enterprise Security Operations</span>
            <span>·</span>
            <span>Signed JWT &amp; Per-User TOTP Protected</span>
          </div>
          <div className="flex items-center gap-3 text-xs font-mono text-slate-600 font-medium">
            <span>Spring Security 6</span>
            <span>·</span>
            <span className="text-teal-700 font-semibold">Strict RBAC</span>
          </div>
        </div>
      </footer>
    </div>
  );
};

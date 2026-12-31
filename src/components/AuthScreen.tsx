import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, Lock, Pizza, ShieldCheck, Loader2, LogOut } from 'lucide-react';
import type { AuthStatus } from '../types';
import { getPosApi, unwrap } from '../lib/posApi';

interface AuthScreenProps {
  authStatus: AuthStatus;
  businessName: string;
  onAuthenticated: (nextStatus: AuthStatus) => void;
}

export function AuthScreen({ authStatus, businessName, onAuthenticated }: AuthScreenProps) {
  const isSetup = !authStatus.hasAdminAccount;
  const isLocked = authStatus.isAuthenticated && authStatus.isLocked;

  const [name, setName] = useState('');
  const [email, setEmail] = useState(authStatus.rememberedEmail ?? '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(Boolean(authStatus.rememberedEmail));
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    try {
      setLoading(true);
      const api = getPosApi();

      if (isLocked) {
        if (!password) {
          setError('Please enter your password to unlock.');
          return;
        }
        const next = await unwrap(api.auth.unlock(password));
        setPassword('');
        onAuthenticated(next);
        return;
      }

      if (isSetup) {
        if (name.trim().length < 2) {
          setError('Please enter the administrator full name.');
          return;
        }
        if (!email.includes('@')) {
          setError('Please enter a valid email address.');
          return;
        }
        if (password.length < 6) {
          setError('Password must be at least 6 characters long.');
          return;
        }
        if (password !== confirmPassword) {
          setError('Password and confirm password do not match.');
          return;
        }
        const next = await unwrap(
          api.auth.setupAdmin({ name: name.trim(), email: email.trim(), password, confirmPassword })
        );
        onAuthenticated(next);
        return;
      }

      // Standard login
      if (!email.includes('@')) {
        setError('Please enter a valid email address.');
        return;
      }
      if (!password) {
        setError('Please enter your password.');
        return;
      }
      const next = await unwrap(
        api.auth.login({ email: email.trim(), password, rememberMe })
      );
      onAuthenticated(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleSwitchAccount = async () => {
    setError(null);
    setLoading(true);
    try {
      const next = await unwrap(getPosApi().auth.logout());
      setPassword('');
      onAuthenticated(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign out.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="h-screen w-screen flex items-center justify-center p-6 overflow-y-auto"
      style={{ backgroundColor: 'var(--bg-main)' }}
    >
      <div className="w-full max-w-[430px] animate-dialog-in">
        {/* Brand Header */}
        <div className="flex items-center gap-3 mb-7 justify-center">
          <div
            className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--accent-bg)', color: 'var(--accent-text)' }}
          >
            <Pizza className="w-6 h-6" />
          </div>
          <div>
            <div className="text-lg font-semibold leading-tight" style={{ color: 'var(--text-primary)' }}>
              {businessName || 'Forno & Crust POS'}
            </div>
            <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Independent Local Desktop Edition
            </div>
          </div>
        </div>

        <div className="pos-card p-7">
          <div className="mb-6">
            <div className="flex items-center gap-2 mb-1.5">
              {isLocked ? (
                <Lock className="w-4 h-4" style={{ color: 'var(--text-secondary)' }} />
              ) : (
                <ShieldCheck className="w-4 h-4" style={{ color: 'var(--text-secondary)' }} />
              )}
              <span className="text-xs font-medium uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                {isLocked ? 'Session Locked' : isSetup ? 'First-Launch Setup' : 'Local Sign In'}
              </span>
            </div>
            <h1 className="text-xl font-semibold" style={{ color: 'var(--text-primary)' }}>
              {isLocked
                ? `Welcome back, ${authStatus.user?.name}`
                : isSetup
                  ? 'Create Administrator Account'
                  : 'Sign in to Counter POS'}
            </h1>
            <p className="text-xs mt-1.5 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              {isLocked
                ? `Enter your password for ${authStatus.user?.email} to resume.`
                : isSetup
                  ? 'Configure the owner/admin login for this computer. Credentials are hashed locally and never stored in source code.'
                  : 'Use the local account configured for this Windows computer.'}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {isSetup && (
              <div>
                <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                  Administrator Name
                </label>
                <input
                  type="text"
                  className="pos-input"
                  placeholder="e.g. Tariq Mahmood"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoFocus
                  autoComplete="name"
                />
              </div>
            )}

            {!isLocked && (
              <div>
                <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                  Email Address
                </label>
                <input
                  type="email"
                  className="pos-input"
                  placeholder="admin@restaurant.local"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoFocus={!isSetup}
                  autoComplete="email"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                {isLocked ? 'Account Password' : 'Password'}
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  className="pos-input pr-10"
                  placeholder={isSetup ? 'At least 6 characters' : 'Enter password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoFocus={isLocked}
                  autoComplete={isSetup ? 'new-password' : 'current-password'}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md cursor-pointer hover:opacity-80"
                  style={{ color: 'var(--text-secondary)' }}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {isSetup && (
              <div>
                <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                  Confirm Password
                </label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  className="pos-input"
                  placeholder="Re-enter password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                />
              </div>
            )}

            {!isSetup && !isLocked && (
              <label className="flex items-center gap-2 text-xs cursor-pointer select-none" style={{ color: 'var(--text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-4 h-4 rounded accent-neutral-700"
                />
                Remember me on this computer
              </label>
            )}

            {error && (
              <div
                className="text-xs px-3 py-2.5 rounded-lg border"
                style={{
                  backgroundColor: 'var(--error-bg)',
                  color: 'var(--error-text)',
                  borderColor: 'var(--error-border)',
                }}
              >
                {error}
              </div>
            )}

            <button type="submit" disabled={loading} className="btn-primary w-full py-2.5">
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              {isLocked
                ? 'Unlock Session'
                : isSetup
                  ? 'Complete Setup & Open POS'
                  : 'Sign In'}
            </button>

            {isLocked && (
              <button
                type="button"
                onClick={handleSwitchAccount}
                disabled={loading}
                className="btn-secondary w-full"
              >
                <LogOut className="w-4 h-4" />
                Sign Out Completely
              </button>
            )}
          </form>
        </div>

        <div className="mt-4 text-center text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          Local SQLite storage isolated to this computer • No cloud sync required
        </div>
      </div>
    </div>
  );
}

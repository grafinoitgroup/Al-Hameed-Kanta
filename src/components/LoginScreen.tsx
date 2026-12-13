import React, { useState } from 'react';
import { Lock, Truck } from 'lucide-react';
import type { StationSettings, UserRole } from '../types/kanta';
import { resolveRoleByPin } from '../utils/weighingMath';

interface LoginScreenProps {
  settings: StationSettings;
  onLogin: (role: UserRole) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ settings, onLogin }) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const matchedRole = resolveRoleByPin(pin, settings.pins);
    if (matchedRole === 'operator' || matchedRole === 'admin') {
      setError('');
      onLogin(matchedRole);
    } else {
      setError('Invalid PIN / غلط پن کوڈ — please verify your access key.');
    }
  };

  const handleKeypadDigit = (digit: string) => {
    setError('');
    setPin((prev) => (prev.length < 8 ? prev + digit : prev));
  };

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col justify-center py-8 px-4 sm:px-6">
      <div className="max-w-4xl w-full mx-auto bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden grid grid-cols-1 lg:grid-cols-[1.1fr_1fr]">
        {/* Left Brand & Station Identity Panel */}
        <div className="bg-slate-900 text-white p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-3 text-slate-300 text-xs font-medium tracking-wide">
              <Truck className="w-4 h-4 text-emerald-400" />
              <span>Grafino IT Group · Weighbridge Suite</span>
            </div>

            <h1 className="mt-6 font-urdu text-3xl font-bold leading-[2.0] text-white" dir="rtl">
              {settings.titleUrdu}
            </h1>
            <p className="font-urdu text-sm text-slate-300 leading-[1.9]" dir="rtl">
              {settings.addressUrdu}
            </p>
            <p className="mt-3 text-sm text-slate-300 leading-relaxed">
              Hybrid online/offline computerized weighbridge software with direct slip printing,
              PDF export, live serial scale capture, and role-governed audit logging.
            </p>
          </div>

          <div className="mt-8 pt-6 border-t border-slate-800 space-y-2">
            <div className="text-xs font-medium text-slate-400">
              Station Reference · {settings.capacityLabel}
            </div>
            <div className="text-xs text-slate-400">
              Enter your assigned PIN key to launch your authorized workspace automatically.
            </div>
          </div>
        </div>

        {/* Right Automatic PIN-Based Login Form (No Manual Role Selection) */}
        <div className="p-8 flex flex-col justify-center">
          <div className="flex items-baseline justify-between gap-4 mb-6">
            <div>
              <h2 className="text-xl font-bold text-slate-900">Sign In</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Enter your PIN key — access role is detected automatically
              </p>
            </div>
            <span className="font-urdu text-base font-bold text-slate-800 leading-[1.8] whitespace-nowrap shrink-0" dir="rtl">
              لاگ ان کریں
            </span>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label htmlFor="pin-input" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Access Key / PIN (پن کوڈ)
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="pin-input"
                  type="password"
                  inputMode="numeric"
                  autoComplete="current-password"
                  autoFocus
                  value={pin}
                  onChange={(e) => {
                    setPin(e.target.value);
                    setError('');
                  }}
                  placeholder="Enter your PIN key"
                  className="w-full pl-9 pr-3 py-3 text-base font-mono tracking-widest border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 focus:border-slate-900"
                />
              </div>
            </div>

            {/* Touch PIN Keypad */}
            <div className="grid grid-cols-3 gap-2">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Clear', '0', 'Back'].map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    if (key === 'Clear') {
                      setPin('');
                      setError('');
                    } else if (key === 'Back') {
                      setPin((p) => p.slice(0, -1));
                      setError('');
                    } else {
                      handleKeypadDigit(key);
                    }
                  }}
                  className="py-2.5 text-sm font-semibold border border-slate-200 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-800 tabular-nums transition-colors"
                >
                  {key}
                </button>
              ))}
            </div>

            {error && (
              <div role="alert" className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {error}
              </div>
            )}

            <button
              type="submit"
              className="w-full py-3 px-4 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap"
            >
              Unlock Terminal · داخل ہوں
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};

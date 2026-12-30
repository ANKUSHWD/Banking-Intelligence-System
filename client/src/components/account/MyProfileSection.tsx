import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Loader2,
  Mail,
  Pencil,
  Phone,
  ShieldCheck,
  Trash2,
  Upload,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext.js';
import { useAccount } from '../../contexts/AccountContext.js';
import { UserAvatar } from '../ProfileDropdown.js';
import { safeHttpUrl } from '../../lib/url.js';
import { useTranslation } from '../../lib/i18n.js';

const MAX_AVATAR_BYTES = 1024 * 1024; // 1 MB
const ALLOWED_AVATAR_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const AVATAR_MAX_DIMENSION = 512;

async function optimizeAvatarToWebP(file: File): Promise<File> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
    return file;
  }
  try {
    const bitmap = await createImageBitmap(file);
    const maxDim = Math.max(bitmap.width, bitmap.height);
    if (file.type === 'image/webp' && maxDim <= AVATAR_MAX_DIMENSION && file.size <= 120 * 1024) {
      bitmap.close();
      return file;
    }
    const scale = maxDim > AVATAR_MAX_DIMENSION ? AVATAR_MAX_DIMENSION / maxDim : 1;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return file;
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const webpBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', 0.85)
    );
    if (!webpBlob || webpBlob.size === 0 || webpBlob.size >= file.size) {
      return file;
    }
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'avatar';
    return new File([webpBlob], `${baseName}.webp`, { type: 'image/webp' });
  } catch {
    return file;
  }
}

function formatDateTime(iso: string | null | undefined, notAvailable: string, locale: string): string {
  if (!iso) return notAvailable;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return notAvailable;
  return d.toLocaleString(locale, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const MyProfileSection: React.FC = () => {
  const { user } = useAuth();
  const { profile, authMeta, updateProfile, uploadAvatar, removeAvatar, requestEmailChange } = useAccount();
  const { t, lang } = useTranslation();
  const dateLocale = lang === 'Hindi' ? 'hi-IN' : 'en-IN';

  const [fullName, setFullName] = useState(profile?.full_name || '');
  const [phoneNumber, setPhoneNumber] = useState(profile?.phone_number || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [avatarModalOpen, setAvatarModalOpen] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarFeedback, setAvatarFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [showEmailEditor, setShowEmailEditor] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [confirmEmail, setConfirmEmail] = useState('');
  const [reauthSecret, setReauthSecret] = useState('');
  const [changingEmail, setChangingEmail] = useState(false);
  const [emailFeedback, setEmailFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setFullName(
      profile?.full_name ||
        (typeof user?.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : '') ||
        ''
    );
    setPhoneNumber(profile?.phone_number || '');
  }, [profile?.full_name, profile?.phone_number, user?.user_metadata?.full_name]);

  useEffect(() => {
    if (!avatarModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !avatarBusy) {
        setAvatarModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [avatarModalOpen, avatarBusy]);

  const currentEmail = authMeta?.email || user?.email || '';
  const createdAt = authMeta?.createdAt || user?.created_at || profile?.created_at;
  const hasPasswordIdentity = Boolean(authMeta?.hasPasswordIdentity);
  const safeAvatarUrl = profile?.avatar_url ? safeHttpUrl(profile.avatar_url) : undefined;

  const handleAvatarSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file) return;

    setAvatarFeedback(null);
    if (!ALLOWED_AVATAR_TYPES.has(file.type)) {
      setAvatarFeedback({ type: 'error', text: t.profile.imageTypeError });
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      setAvatarFeedback({ type: 'error', text: t.profile.imageSizeError });
      return;
    }

    setAvatarBusy(true);
    try {
      const optimized = await optimizeAvatarToWebP(file);
      await uploadAvatar(optimized);
      setAvatarFeedback({ type: 'success', text: t.profile.avatarUpdated });
    } catch (err: any) {
      setAvatarFeedback({ type: 'error', text: err?.message || t.profile.avatarUploadFailed });
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleRemoveAvatar = async () => {
    setAvatarFeedback(null);
    setAvatarBusy(true);
    try {
      await removeAvatar();
      setAvatarFeedback({ type: 'success', text: t.profile.avatarRemoved });
    } catch (err: any) {
      setAvatarFeedback({ type: 'error', text: err?.message || t.profile.avatarRemoveFailed });
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileFeedback(null);
    const trimmedName = fullName.replace(/\s+/g, ' ').trim();
    if (trimmedName.length < 2 || trimmedName.length > 100) {
      setProfileFeedback({ type: 'error', text: t.profile.invalidName });
      return;
    }
    const trimmedPhone = phoneNumber.trim();
    if (trimmedPhone && !/^\+?[0-9\s\-()]{7,20}$/.test(trimmedPhone)) {
      setProfileFeedback({
        type: 'error',
        text: t.profile.invalidPhone,
      });
      return;
    }

    setSavingProfile(true);
    try {
      await updateProfile({
        full_name: trimmedName,
        phone_number: trimmedPhone || null,
      });
      setProfileFeedback({ type: 'success', text: t.profile.updatedSuccess });
    } catch (err: any) {
      setProfileFeedback({ type: 'error', text: err?.message || t.profile.updatedFailed });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmailFeedback(null);
    const candidate = newEmail.trim();
    const confirmCandidate = confirmEmail.trim();

    if (!candidate || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(candidate)) {
      setEmailFeedback({ type: 'error', text: t.profile.enterValidEmail });
      return;
    }
    if (candidate.toLowerCase() !== confirmCandidate.toLowerCase()) {
      setEmailFeedback({ type: 'error', text: t.profile.emailsMismatch });
      return;
    }
    if (candidate.toLowerCase() === currentEmail.toLowerCase()) {
      setEmailFeedback({ type: 'error', text: t.profile.emailUnchanged });
      return;
    }
    if (!reauthSecret.trim()) {
      setEmailFeedback({
        type: 'error',
        text: hasPasswordIdentity
          ? t.profile.enterCurrentPassword
          : t.profile.enterCurrentEmail,
      });
      return;
    }

    setChangingEmail(true);
    try {
      await requestEmailChange(
        candidate,
        hasPasswordIdentity
          ? { currentPassword: reauthSecret }
          : { confirmationEmail: reauthSecret.trim() }
      );
      setEmailFeedback({
        type: 'success',
        text: `${t.profile.emailCheckSentPrefix} ${candidate}. ${t.profile.emailCheckSentSuffix}`,
      });
      setNewEmail('');
      setConfirmEmail('');
      setReauthSecret('');
      setShowEmailEditor(false);
    } catch (err: any) {
      setEmailFeedback({ type: 'error', text: err?.message || t.profile.emailChangeFailed });
    } finally {
      setChangingEmail(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Avatar & Account Overview Card */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center gap-5">
          <button
            type="button"
            onClick={() => {
              setAvatarFeedback(null);
              setAvatarModalOpen(true);
            }}
            aria-label={t.profile.openPicAria}
            title={t.profile.openPicAria}
            className="group relative self-start rounded-full focus:outline-none cursor-pointer"
          >
            <UserAvatar
              avatarUrl={profile?.avatar_url}
              fullName={fullName}
              email={currentEmail}
              sizeClass="w-20 h-20"
              textClass="text-2xl"
            />
            <span
              aria-hidden="true"
              className="absolute bottom-0 right-0 w-7 h-7 rounded-full bg-sky-600 group-hover:bg-sky-500 text-white border-2 border-white dark:border-slate-900 flex items-center justify-center shadow-md transition-colors"
            >
              <Camera className="w-3.5 h-3.5" />
            </span>
          </button>

          <div className="flex-1 min-w-0 space-y-1">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white truncate">
              {profile?.full_name || t.profile.memberFallback}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{currentEmail}</p>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 rounded-xl p-3 max-w-xs">
            <span className="text-slate-500 dark:text-slate-400 block mb-0.5">{t.profile.accountCreatedLabel}</span>
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              {formatDateTime(createdAt, t.profile.notAvailable, dateLocale)}
            </span>
          </div>
        </div>
      </section>

      {/* Personal Details (Full Name, Phone Number, and Registered Email) */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-6 shadow-sm">
        <h3 className="text-base font-bold text-slate-900 dark:text-white">{t.profile.personalDetailsHeading}</h3>

        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="profile-full-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t.profile.fullNameLabel}
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" aria-hidden="true" />
                <input
                  id="profile-full-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder={t.profile.fullNamePlaceholder}
                  className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:border-sky-500"
                />
              </div>
            </div>

            <div>
              <label htmlFor="profile-phone" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t.profile.mobileNumberLabel} <span className="text-slate-400 font-normal">{t.profile.optionalHint}</span>
              </label>
              <div className="relative">
                <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" aria-hidden="true" />
                <input
                  id="profile-phone"
                  type="tel"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder={t.profile.phonePlaceholder}
                  className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:border-sky-500"
                />
              </div>
            </div>
          </div>

          {profileFeedback && (
            <div
              role={profileFeedback.type === 'error' ? 'alert' : 'status'}
              className={`p-3 rounded-xl text-xs flex items-center gap-2 border ${
                profileFeedback.type === 'error'
                  ? 'bg-rose-500/10 border-rose-500/20 text-rose-600 dark:text-rose-400'
                  : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {profileFeedback.type === 'error' ? (
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
              )}
              <span>{profileFeedback.text}</span>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingProfile}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-semibold shadow-sm cursor-pointer"
            >
              {savingProfile && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{savingProfile ? t.profile.savingProfileBtn : t.profile.saveProfileBtn}</span>
            </button>
          </div>
        </form>

        {/* Registered Email Address inside Personal Details */}
        <div className="pt-5 border-t border-slate-100 dark:border-slate-800 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {t.profile.registeredEmailLabel}
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                    authMeta?.emailVerified
                      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25'
                      : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/25'
                  }`}
                >
                  <ShieldCheck className="w-3 h-3" />
                  {authMeta?.emailVerified ? t.profile.verifiedBadge : t.profile.unverifiedBadge}
                </span>
              </div>
              <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{currentEmail}</p>
              {authMeta?.pendingEmail && (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  {t.profile.pendingVerificationFor} <strong>{authMeta.pendingEmail}</strong>
                </p>
              )}
            </div>

            {!showEmailEditor && (
              <button
                type="button"
                onClick={() => {
                  setEmailFeedback(null);
                  setShowEmailEditor(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 text-sky-500" />
                <span>{t.profile.changeEmailBtn}</span>
              </button>
            )}
          </div>

          {emailFeedback && !showEmailEditor && (
            <div
              role={emailFeedback.type === 'error' ? 'alert' : 'status'}
              className={`p-3 rounded-xl text-xs flex items-center gap-2 border ${
                emailFeedback.type === 'error'
                  ? 'bg-rose-500/10 border-rose-500/20 text-rose-600 dark:text-rose-400'
                  : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {emailFeedback.type === 'error' ? (
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
              )}
              <span>{emailFeedback.text}</span>
            </div>
          )}

          {showEmailEditor && (
            <form
              onSubmit={handleEmailChange}
              className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="profile-new-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t.profile.newEmailLabel}
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" aria-hidden="true" />
                    <input
                      id="profile-new-email"
                      type="email"
                      required
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      placeholder="new-email@example.com"
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:border-sky-500"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="profile-confirm-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t.profile.confirmEmailLabel}
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" aria-hidden="true" />
                    <input
                      id="profile-confirm-email"
                      type="email"
                      required
                      value={confirmEmail}
                      onChange={(e) => setConfirmEmail(e.target.value)}
                      placeholder={t.profile.confirmEmailPlaceholder}
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:border-sky-500"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="profile-email-reauth" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {hasPasswordIdentity ? t.profile.reauthPasswordLabel : t.profile.reauthEmailLabel}
                </label>
                <input
                  id="profile-email-reauth"
                  type={hasPasswordIdentity ? 'password' : 'email'}
                  required
                  value={reauthSecret}
                  onChange={(e) => setReauthSecret(e.target.value)}
                  placeholder={hasPasswordIdentity ? t.profile.reauthPasswordPlaceholder : currentEmail}
                  autoComplete="off"
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:border-sky-500"
                />
              </div>

              {emailFeedback && (
                <div
                  role={emailFeedback.type === 'error' ? 'alert' : 'status'}
                  className={`p-3 rounded-xl text-xs flex items-center gap-2 border ${
                    emailFeedback.type === 'error'
                      ? 'bg-rose-500/10 border-rose-500/20 text-rose-600 dark:text-rose-400'
                      : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {emailFeedback.type === 'error' ? (
                    <AlertCircle className="w-4 h-4 flex-shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                  )}
                  <span>{emailFeedback.text}</span>
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  disabled={changingEmail}
                  onClick={() => {
                    setShowEmailEditor(false);
                    setNewEmail('');
                    setConfirmEmail('');
                    setReauthSecret('');
                    setEmailFeedback(null);
                  }}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={changingEmail}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                >
                  {changingEmail && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{changingEmail ? t.profile.sendingVerification : t.profile.sendVerification}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </section>

      {/* Profile Picture Modal (opens when clicking profile icon) */}
      {avatarModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t.profile.profilePictureHeading}
          onClick={() => {
            if (!avatarBusy) setAvatarModalOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-page-enter"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">{t.profile.profilePictureHeading}</h3>
              <button
                type="button"
                disabled={avatarBusy}
                onClick={() => setAvatarModalOpen(false)}
                aria-label={t.profile.closePicModalAria}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 flex flex-col items-center justify-center space-y-4">
              {safeAvatarUrl ? (
                <img
                  src={safeAvatarUrl}
                  alt={fullName ? `${fullName} ${t.profile.profilePicAltSuffix}` : t.profile.profilePictureHeading}
                  loading="lazy"
                  decoding="async"
                  className="w-48 h-48 rounded-2xl object-cover border border-slate-200 dark:border-slate-700 shadow-md bg-slate-100 dark:bg-slate-800"
                />
              ) : (
                <div className="w-48 h-48 rounded-2xl bg-slate-100 dark:bg-slate-800/70 border border-dashed border-slate-300 dark:border-slate-700 flex flex-col items-center justify-center text-slate-500 dark:text-slate-400 space-y-2">
                  <User className="w-12 h-12 opacity-50" aria-hidden="true" />
                  <span className="text-xs font-medium">{t.profile.noProfileImage}</span>
                </div>
              )}

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {t.profile.imageConstraint}
              </p>

              {avatarFeedback && (
                <div
                  role={avatarFeedback.type === 'error' ? 'alert' : 'status'}
                  className={`w-full p-2.5 rounded-xl text-xs flex items-center gap-1.5 border ${
                    avatarFeedback.type === 'error'
                      ? 'bg-rose-500/10 border-rose-500/20 text-rose-600 dark:text-rose-400'
                      : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {avatarFeedback.type === 'error' ? (
                    <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0" />
                  )}
                  <span>{avatarFeedback.text}</span>
                </div>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleAvatarSelected}
              className="hidden"
              aria-label={t.profile.choosePicAria}
            />

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-center gap-2.5">
              {safeAvatarUrl ? (
                <>
                  <button
                    type="button"
                    disabled={avatarBusy}
                    onClick={() => fileInputRef.current?.click()}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                  >
                    {avatarBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{t.profile.changeImage}</span>
                  </button>
                  <button
                    type="button"
                    disabled={avatarBusy}
                    onClick={handleRemoveAvatar}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-200 dark:border-rose-500/30 bg-white dark:bg-slate-900 hover:bg-rose-50 dark:hover:bg-rose-500/10 text-xs font-semibold text-rose-600 dark:text-rose-400 disabled:opacity-60 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t.profile.removeImage}</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={avatarBusy}
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                >
                  {avatarBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{t.profile.uploadImage}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

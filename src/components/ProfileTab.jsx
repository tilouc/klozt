import { useEffect, useRef, useState } from "react";
import { Check, Sparkle, Trash, UploadSimple } from "@phosphor-icons/react";
import { useProfile } from "../hooks/useSupabaseData.js";
import {
  pushAvatarHistory,
  readAvatarHistory,
  rollbackAvatarHistory,
  writeAvatarHistory,
} from "../lib/avatar-history.js";
import { normalizeFitPreference } from "../lib/fit-engine.js";
import { prepareUploadedPhoto } from "../lib/image-prep.js";
import { t } from "../lib/settings.js";
import { generateStudioAvatar } from "../services/fal.js";

const FIT_OPTIONS = [
  { id: "fitted", labelKey: "profile.fitFitted" },
  { id: "regular", labelKey: "profile.fitRegular" },
  { id: "relaxed", labelKey: "profile.fitRelaxed" },
];

export function ProfileTab({ language = "en", sizeSystem = "eu", userId, profileState = null, onProfileSync }) {
  const fileInputRef = useRef(null);
  const ownedProfile = useProfile(profileState ? null : userId);
  const { profile, loading, saving, error: profileError, updateProfile } = profileState || ownedProfile;
  const [draft, setDraft] = useState(profile);
  const [status, setStatus] = useState("");
  const [localError, setLocalError] = useState("");
  const [generatingStudio, setGeneratingStudio] = useState(false);
  const [avatarHistory, setAvatarHistory] = useState(() => readAvatarHistory(userId));

  useEffect(() => {
    setDraft(profile);
    if (!loading) {
      onProfileSync?.(profile);
      const stored = readAvatarHistory(userId);
      if (profile.referenceImage && !stored.some((entry) => entry.imageUrl === profile.referenceImage)) {
        const seeded = writeAvatarHistory(userId, pushAvatarHistory(stored, { imageUrl: profile.referenceImage, kind: "upload" }));
        setAvatarHistory(seeded);
      } else {
        setAvatarHistory(stored);
      }
    }
  }, [loading, onProfileSync, profile, userId]);

  const recordAvatarSnapshot = (imageUrl, kind = "upload") => {
    if (!imageUrl) return;
    setAvatarHistory((current) => writeAvatarHistory(userId, pushAvatarHistory(current, { imageUrl, kind })));
  };

  const handleFileChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setLocalError("");
    setStatus("");
    try {
      const dataUrl = await prepareUploadedPhoto(file, 1024, 0.85);
      setDraft((current) => ({ ...current, referenceImage: dataUrl }));
      recordAvatarSnapshot(dataUrl, "upload");
      setStatus(t(language, "profile.photoLoaded"));
    } catch (uploadError) {
      setLocalError(uploadError?.message || t(language, "profile.photoError"));
    }
  };

  const handleGenerateStudio = async () => {
    if (!draft.referenceImage || generatingStudio) return;
    setGeneratingStudio(true);
    setLocalError("");
    setStatus("");
    try {
      recordAvatarSnapshot(draft.referenceImage, "upload");
      const studioUrl = await generateStudioAvatar(draft.referenceImage, draft);
      setDraft((current) => ({ ...current, referenceImage: studioUrl }));
      recordAvatarSnapshot(studioUrl, "studio");
      setStatus(t(language, "profile.photoLoaded"));
    } catch (err) {
      setLocalError(err?.message || t(language, "profile.studioError"));
    } finally {
      setGeneratingStudio(false);
    }
  };

  const handleRollbackAvatar = (entryId) => {
    const { selected, history } = rollbackAvatarHistory(avatarHistory, entryId);
    if (!selected) return;
    const savedHistory = writeAvatarHistory(userId, history);
    setAvatarHistory(savedHistory);
    setDraft((current) => ({ ...current, referenceImage: selected.imageUrl }));
    setStatus(t(language, "profile.photoLoaded"));
    setLocalError("");
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setLocalError("");
    setStatus("");
    try {
      const persisted = await updateProfile(draft);
      if (persisted.referenceImage) {
        recordAvatarSnapshot(persisted.referenceImage, "upload");
      }
      onProfileSync?.(persisted);
      setStatus(t(language, "profile.synced"));
    } catch (saveError) {
      setLocalError(saveError?.message || t(language, "profile.saveError"));
    }
  };

  if (loading) {
    return (
      <section aria-label="user profile" aria-busy="true" className="space-y-4">
        <div className="grid grid-cols-3 gap-2.5">
          <div className="h-9 bg-surface-subtle animate-pulse" />
          <div className="h-9 bg-surface-subtle animate-pulse" />
          <div className="h-9 bg-surface-subtle animate-pulse" />
        </div>
        <p className="sr-only">loading profile</p>
      </section>
    );
  }

  const displayError = localError || profileError;

  return (
    <section aria-label="user profile" className="space-y-5">
      <form className="space-y-5" onSubmit={handleSubmit}>
        <div className="grid grid-cols-3 gap-4">
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[11.5px] text-muted">{t(language, "profile.height")}</span>
            <input
              type="number"
              inputMode="decimal"
              min="100"
              max="250"
              placeholder="178"
              value={draft.heightCm}
              onChange={(event) => setDraft((current) => ({ ...current, heightCm: event.target.value }))}
              className="font-mono w-full bg-transparent border-b border-border px-0.5 py-2 text-[14.5px] text-foreground placeholder:text-muted/70 focus:outline-none focus:border-foreground"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-mono text-[11.5px] text-muted">{t(language, "profile.weight")}</span>
            <input
              type="number"
              inputMode="decimal"
              min="30"
              max="250"
              placeholder="72"
              value={draft.weightKg}
              onChange={(event) => setDraft((current) => ({ ...current, weightKg: event.target.value }))}
              className="font-mono w-full bg-transparent border-b border-border px-0.5 py-2 text-[14.5px] text-foreground placeholder:text-muted/70 focus:outline-none focus:border-foreground"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-mono text-[11.5px] text-muted">{t(language, "profile.foot")}</span>
            <input
              type="number"
              inputMode="decimal"
              min="14"
              max="38"
              step="0.5"
              placeholder="27.5"
              value={draft.footLengthCm || ""}
              onChange={(event) => setDraft((current) => ({ ...current, footLengthCm: event.target.value }))}
              className="font-mono w-full bg-transparent border-b border-border px-0.5 py-2 text-[14.5px] text-foreground placeholder:text-muted/70 focus:outline-none focus:border-foreground"
            />
          </label>
        </div>

        <div className="flex flex-col gap-2">
          <span className="font-mono text-[11.5px] text-muted">{t(language, "profile.fit")}</span>
          <div className="archive-rail-grid grid-cols-3" role="group" aria-label={t(language, "profile.fit")}>
            {FIT_OPTIONS.map((option) => {
              const active = normalizeFitPreference(draft.fitPreference) === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setDraft((current) => ({ ...current, fitPreference: option.id }))}
                  className="archive-rail-btn h-9 font-mono text-[12px]"
                >
                  {t(language, option.labelKey)}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-3 pt-4 border-t border-dashed border-border/80">
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono text-[11.5px] text-muted">{t(language, "profile.avatarPhoto")}</span>
            <span className="text-[11.5px] text-muted/85">{t(language, "profile.avatarHint")}</span>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,.heic,.heif"
              hidden
              onChange={handleFileChange}
            />
            <button
              type="button"
              disabled={generatingStudio}
              onClick={() => fileInputRef.current?.click()}
              className="archive-btn flex-1 min-w-0 inline-flex items-center justify-center gap-1.5 bg-transparent border border-border h-11 px-3 text-[13px] font-medium text-foreground disabled:opacity-45 cursor-pointer"
            >
              <UploadSimple size={16} className="shrink-0" aria-hidden="true" />
              <span className="truncate">
                {draft.referenceImage ? t(language, "profile.replacePhoto") : t(language, "profile.uploadPhoto")}
              </span>
            </button>
            {draft.referenceImage && (
              <button
                type="button"
                disabled={generatingStudio}
                onClick={() => void handleGenerateStudio()}
                title="fal.ai studio avatar"
                className="archive-btn shrink-0 inline-flex items-center justify-center gap-1.5 h-11 px-3 border border-border font-mono text-[12px] text-foreground disabled:opacity-45 cursor-pointer"
              >
                <Sparkle size={14} aria-hidden="true" />
                <span>{generatingStudio ? t(language, "profile.studioBusy") : t(language, "profile.studio")}</span>
              </button>
            )}
            {draft.referenceImage && (
              <button
                type="button"
                disabled={generatingStudio}
                onClick={() => setDraft((current) => ({ ...current, referenceImage: "" }))}
                aria-label={t(language, "profile.clear")}
                title={t(language, "profile.clear")}
                className="archive-btn shrink-0 inline-flex items-center justify-center h-11 w-11 border border-border text-muted hover:text-destructive transition-colors disabled:opacity-45 cursor-pointer"
              >
                <Trash size={15} aria-hidden="true" />
              </button>
            )}
          </div>

          {draft.referenceImage && (
            <figure className="m-0 pt-0.5">
              <div className="archive-frame overflow-hidden">
                <img
                  src={draft.referenceImage}
                  alt="user base avatar preview"
                  className="w-full max-h-52 object-contain"
                />
              </div>
            </figure>
          )}

          {avatarHistory.length > 1 && (
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="font-mono text-[11px] text-muted">{t(language, "profile.history")}</span>
              <div className="flex items-center gap-1.5">
                {avatarHistory.map((entry) => {
                  const isCurrent = entry.imageUrl === draft.referenceImage;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => handleRollbackAvatar(entry.id)}
                      aria-pressed={isCurrent}
                      title={entry.kind}
                      className={`relative w-10 h-12 border overflow-hidden bg-surface cursor-pointer transition-colors ${
                        isCurrent ? "border-foreground" : "border-border/70 opacity-65 hover:opacity-100"
                      }`}
                    >
                      <img src={entry.imageUrl} alt={entry.kind} className="w-full h-full object-cover" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {displayError && (
          <p className="m-0 font-mono text-[12.5px] text-destructive" role="alert">
            {displayError}
          </p>
        )}
        {status && (
          <p className="m-0 font-mono text-[12.5px] text-success" role="status">
            {status}
          </p>
        )}

        <button
          type="submit"
          disabled={saving || generatingStudio}
          className="archive-cta w-full inline-flex items-center justify-center gap-2 bg-primary text-primary-foreground border border-primary h-11 px-4 text-[13.5px] font-medium hover:opacity-88 disabled:opacity-45 disabled:cursor-wait cursor-pointer"
        >
          <Check size={16} weight="bold" aria-hidden="true" />
          {saving ? t(language, "profile.saving") : t(language, "profile.saveProfile")}
        </button>
      </form>
    </section>
  );
}

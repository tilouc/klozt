import { useEffect, useRef, useState } from "react";
import { Check, Trash, UploadSimple } from "@phosphor-icons/react";
import { useProfile } from "../hooks/useSupabaseData.js";
import { t } from "../lib/settings.js";

function fileToCompressedDataUrl(file, maxDimension = 1024) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("could not read the selected image file."));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error("selected file is not a valid image."));
      image.onload = () => {
        const scale = Math.min(1, maxDimension / Math.max(image.width, image.height));
        const width = Math.max(1, Math.round(image.width * scale));
        const height = Math.max(1, Math.round(image.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(image, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", 0.85));
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export function ProfileTab({ language = "en", sizeSystem = "eu", userId, onProfileSync }) {
  const fileInputRef = useRef(null);
  const { profile, loading, saving, error: profileError, updateProfile } = useProfile(userId);
  const [draft, setDraft] = useState(profile);
  const [status, setStatus] = useState("");
  const [localError, setLocalError] = useState("");

  useEffect(() => {
    setDraft(profile);
    if (!loading) onProfileSync?.(profile);
  }, [loading, onProfileSync, profile]);

  const handleFileChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setLocalError("");
    setStatus("");
    try {
      const dataUrl = await fileToCompressedDataUrl(file);
      setDraft((current) => ({ ...current, referenceImage: dataUrl }));
      setStatus(t(language, "profile.photoLoaded"));
    } catch (uploadError) {
      setLocalError(uploadError?.message || "could not process the selected photo.");
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setLocalError("");
    setStatus("");
    try {
      const persisted = await updateProfile(draft);
      onProfileSync?.(persisted);
      setStatus(t(language, "profile.synced"));
    } catch (saveError) {
      setLocalError(saveError?.message || "could not save profile.");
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
    <section aria-label="user profile" className="space-y-6">
      <form className="space-y-6" onSubmit={handleSubmit}>
        <div className="grid grid-cols-3 gap-4">
          <label className="flex flex-col gap-1.5">
            <span className="font-mono text-[12px] text-muted">{t(language, "profile.height")}</span>
            <input
              type="number"
              inputMode="decimal"
              min="100"
              max="250"
              placeholder="178"
              value={draft.heightCm}
              onChange={(event) => setDraft((current) => ({ ...current, heightCm: event.target.value }))}
              className="font-mono w-full bg-transparent border-b border-border px-0.5 py-2.5 text-[15px] text-foreground placeholder:text-muted/70 focus:outline-none focus:border-foreground"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="font-mono text-[12px] text-muted">{t(language, "profile.weight")}</span>
            <input
              type="number"
              inputMode="decimal"
              min="30"
              max="250"
              placeholder="72"
              value={draft.weightKg}
              onChange={(event) => setDraft((current) => ({ ...current, weightKg: event.target.value }))}
              className="font-mono w-full bg-transparent border-b border-border px-0.5 py-2.5 text-[15px] text-foreground placeholder:text-muted/70 focus:outline-none focus:border-foreground"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="font-mono text-[12px] text-muted">{t(language, "profile.shoe")} ({sizeSystem})</span>
            <input
              type="text"
              inputMode="decimal"
              maxLength={8}
              placeholder={sizeSystem === "us" ? "10" : sizeSystem === "uk" ? "9" : "43"}
              value={draft.shoeSizeEu || ""}
              onChange={(event) => setDraft((current) => ({ ...current, shoeSizeEu: event.target.value }))}
              className="font-mono w-full bg-transparent border-b border-border px-0.5 py-2.5 text-[15px] text-foreground placeholder:text-muted/70 focus:outline-none focus:border-foreground"
            />
          </label>
        </div>

        <div className="space-y-3.5">
          <div className="space-y-1.5">
            <span className="font-mono block text-[12px] text-muted">{t(language, "profile.avatarPhoto")}</span>
            <p className="m-0 text-[13.5px] leading-relaxed text-muted">
              {t(language, "profile.avatarHint")}
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              hidden
              onChange={handleFileChange}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="archive-btn flex-1 inline-flex items-center justify-center gap-2 bg-transparent border border-border h-11 px-4 text-[13.5px] font-medium text-foreground cursor-pointer"
            >
              <UploadSimple size={17} aria-hidden="true" />
              {draft.referenceImage ? t(language, "profile.replacePhoto") : t(language, "profile.uploadPhoto")}
            </button>
            {draft.referenceImage && (
              <button
                type="button"
                onClick={() => setDraft((current) => ({ ...current, referenceImage: "" }))}
                className="archive-btn inline-flex items-center justify-center gap-1.5 h-11 px-4 border border-border font-mono text-[12px] text-muted hover:text-destructive transition-colors cursor-pointer"
              >
                <Trash size={15} aria-hidden="true" /> {t(language, "profile.clear")}
              </button>
            )}
          </div>

          {draft.referenceImage && (
            <figure className="m-0 pt-1">
              <div className="overflow-hidden archive-sheet border border-border/80">
                <img
                  src={draft.referenceImage}
                  alt="user base avatar preview"
                  className="w-full max-h-60 object-contain"
                />
              </div>
            </figure>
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
          disabled={saving}
          className="w-full inline-flex items-center justify-center gap-2 bg-primary text-primary-foreground border border-primary h-11 px-4 text-[13.5px] font-medium transition-opacity hover:opacity-88 disabled:opacity-45 disabled:cursor-wait cursor-pointer"
        >
          <Check size={16} weight="bold" aria-hidden="true" />
          {saving ? t(language, "profile.saving") : t(language, "profile.saveProfile")}
        </button>
      </form>
    </section>
  );
}

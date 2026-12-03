import { useEffect, useRef, useState } from "react";
import { Check, Trash, UploadSimple } from "@phosphor-icons/react";
import { useProfile } from "../hooks/useSupabaseData.js";

const FIT_OPTIONS = [
  { id: "slim", label: "slim" },
  { id: "regular", label: "regular" },
  { id: "boxy", label: "boxy" },
];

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

export function ProfileTab({ userId, onProfileSync }) {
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
      setStatus("photo loaded. click save profile to sync.");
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
      setStatus("profile synced to cloud.");
    } catch (saveError) {
      setLocalError(saveError?.message || "could not save profile.");
    }
  };

  if (loading) {
    return (
      <section
        aria-label="user profile"
        aria-busy="true"
        className="rounded-sm bg-surface border border-border p-4 space-y-4"
      >
        <div className="space-y-2">
          <div className="h-4 w-32 rounded-sm bg-surface-subtle animate-pulse" />
          <div className="h-3 w-52 rounded-sm bg-surface-subtle animate-pulse" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="h-10 rounded-sm bg-surface-subtle animate-pulse" />
          <div className="h-10 rounded-sm bg-surface-subtle animate-pulse" />
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div className="h-9 rounded-sm bg-surface-subtle animate-pulse" />
          <div className="h-9 rounded-sm bg-surface-subtle animate-pulse" />
          <div className="h-9 rounded-sm bg-surface-subtle animate-pulse" />
        </div>
        <div className="aspect-[3/4] max-h-48 w-full rounded-sm bg-surface-subtle animate-pulse" />
        <p className="sr-only">loading biometric profile</p>
      </section>
    );
  }

  const displayError = localError || profileError;

  return (
    <section
      aria-label="user profile"
      className="rounded-sm bg-surface border border-border p-4 space-y-5"
    >
      <header className="space-y-1 border-b border-border pb-3">
        <h2 className="text-sm font-bold tracking-tight text-foreground">biometric profile</h2>
        <p className="text-xs leading-relaxed text-muted">
          synced to cloud and used for claude sizing and virtual try-ons.
        </p>
      </header>

      <form className="space-y-4" onSubmit={handleSubmit}>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-muted">height (cm)</span>
            <input
              type="number"
              inputMode="decimal"
              min="100"
              max="250"
              placeholder="178"
              value={draft.heightCm}
              onChange={(event) => setDraft((current) => ({ ...current, heightCm: event.target.value }))}
              className="font-mono w-full rounded-sm bg-surface-subtle border border-border px-3 py-2 text-xs text-foreground placeholder:text-muted focus:outline-none focus:border-foreground"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-muted">weight (kg)</span>
            <input
              type="number"
              inputMode="decimal"
              min="30"
              max="250"
              placeholder="72"
              value={draft.weightKg}
              onChange={(event) => setDraft((current) => ({ ...current, weightKg: event.target.value }))}
              className="font-mono w-full rounded-sm bg-surface-subtle border border-border px-3 py-2 text-xs text-foreground placeholder:text-muted focus:outline-none focus:border-foreground"
            />
          </label>
        </div>

        <fieldset className="space-y-2 border-0 p-0 m-0">
          <legend className="text-[11px] font-medium text-muted">fit preference</legend>
          <div className="grid grid-cols-3 gap-2">
            {FIT_OPTIONS.map((option) => {
              const active = draft.fitPreference === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setDraft((current) => ({ ...current, fitPreference: option.id }))}
                  className={`rounded-sm px-3 py-2 text-xs font-semibold border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer ${
                    active
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-surface-subtle text-muted border-border hover:text-foreground hover:bg-surface-elevated"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="space-y-2.5">
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-muted">base avatar photo (url or local upload)</span>
            <input
              type="text"
              placeholder="https://example.com/my-photo.jpg"
              value={draft.referenceImage.startsWith("data:") ? "" : draft.referenceImage}
              onChange={(event) => setDraft((current) => ({ ...current, referenceImage: event.target.value }))}
              className="w-full rounded-sm bg-surface-subtle border border-border px-3 py-2 text-xs text-foreground placeholder:text-muted focus:outline-none focus:border-foreground"
            />
          </label>

          <div className="flex flex-wrap items-center gap-2">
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
              className="inline-flex items-center gap-1.5 rounded-sm bg-surface-subtle border border-border px-3 py-1.5 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer"
            >
              <UploadSimple size={14} aria-hidden="true" /> upload photo
            </button>
            {draft.referenceImage && (
              <button
                type="button"
                onClick={() => setDraft((current) => ({ ...current, referenceImage: "" }))}
                className="inline-flex items-center gap-1 rounded-sm bg-surface-subtle border border-border px-3 py-1.5 text-xs text-muted transition-colors duration-150 hover:text-destructive hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer"
              >
                <Trash size={13} aria-hidden="true" /> clear
              </button>
            )}
          </div>

          {draft.referenceImage && (
            <figure className="pt-1 space-y-1.5">
              <div className="overflow-hidden rounded-sm bg-surface-subtle border border-border">
                <img
                  src={draft.referenceImage}
                  alt="user base avatar preview"
                  className="w-full max-h-56 object-contain"
                />
              </div>
              <figcaption className="font-mono text-[10px] text-muted">
                {draft.referenceImage.startsWith("data:") ? "local photo (base64)" : "remote image url"}
              </figcaption>
            </figure>
          )}
        </div>

        {displayError && (
          <p className="font-mono text-xs text-destructive" role="alert">
            {displayError}
          </p>
        )}
        {status && (
          <p className="font-mono text-xs text-success" role="status">
            {status}
          </p>
        )}

        <button
          type="submit"
          disabled={saving}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-sm bg-primary text-primary-foreground border border-primary px-4 py-2.5 text-xs font-semibold transition-colors duration-150 hover:bg-surface-elevated hover:text-foreground hover:border-border disabled:bg-surface-subtle disabled:text-muted disabled:border-border disabled:cursor-wait focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer"
        >
          <Check size={14} weight="bold" aria-hidden="true" />
          {saving ? "saving..." : "save profile"}
        </button>
      </form>
    </section>
  );
}

import { useEffect, useRef, useState } from "react";
import { Check, SpinnerGap, Trash, UploadSimple } from "@phosphor-icons/react";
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
      setStatus("profile synced to supabase.");
    } catch (saveError) {
      setLocalError(saveError?.message || "could not save profile.");
    }
  };

  if (loading) {
    return (
      <section className="panel-card" aria-label="user profile">
        <p className="scanner-panel__loading">
          <SpinnerGap size={14} className="scanner-spinner" aria-hidden="true" /> loading profile from cloud...
        </p>
      </section>
    );
  }

  const displayError = localError || profileError;

  return (
    <section className="panel-card" aria-label="user profile">
      <div className="panel-card__header">
        <h2 className="panel-card__title">biometric profile</h2>
        <p className="panel-card__subtitle">
          synced to supabase profiles (height, weight, base avatar) and injected into sizing and virtual try-on calls.
        </p>
      </div>

      <form className="profile-form" onSubmit={handleSubmit}>
        <div className="profile-metrics-grid">
          <label className="profile-field">
            <span>height (cm)</span>
            <input
              type="number"
              inputMode="decimal"
              min="100"
              max="250"
              placeholder="178"
              value={draft.heightCm}
              onChange={(event) => setDraft((current) => ({ ...current, heightCm: event.target.value }))}
            />
          </label>

          <label className="profile-field">
            <span>weight (kg)</span>
            <input
              type="number"
              inputMode="decimal"
              min="30"
              max="250"
              placeholder="72"
              value={draft.weightKg}
              onChange={(event) => setDraft((current) => ({ ...current, weightKg: event.target.value }))}
            />
          </label>
        </div>

        <fieldset className="profile-fieldset">
          <legend>fit preference</legend>
          <div className="fit-options">
            {FIT_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`fit-option${draft.fitPreference === option.id ? " is-active" : ""}`}
                aria-pressed={draft.fitPreference === option.id}
                onClick={() => setDraft((current) => ({ ...current, fitPreference: option.id }))}
              >
                {option.label}
              </button>
            ))}
          </div>
        </fieldset>

        <div className="profile-field">
          <span>base avatar photo (url or local upload)</span>
          <input
            type="text"
            placeholder="https://example.com/my-photo.jpg"
            value={draft.referenceImage.startsWith("data:") ? "" : draft.referenceImage}
            onChange={(event) => setDraft((current) => ({ ...current, referenceImage: event.target.value }))}
          />
          <div className="profile-upload-row">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              hidden
              onChange={handleFileChange}
            />
            <button
              type="button"
              className="secondary-action-button"
              onClick={() => fileInputRef.current?.click()}
            >
              <UploadSimple size={14} aria-hidden="true" /> upload local photo
            </button>
            {draft.referenceImage && (
              <button
                type="button"
                className="ghost-action-button"
                onClick={() => setDraft((current) => ({ ...current, referenceImage: "" }))}
              >
                <Trash size={14} aria-hidden="true" /> clear
              </button>
            )}
          </div>
          {draft.referenceImage && (
            <figure className="profile-photo-preview">
              <img src={draft.referenceImage} alt="user base avatar preview" />
              <figcaption>
                {draft.referenceImage.startsWith("data:") ? "local photo (base64)" : "remote image url"}
              </figcaption>
            </figure>
          )}
        </div>

        {displayError && <p className="page-scanner__error" role="alert">{displayError}</p>}
        {status && <p className="profile-status" role="status">{status}</p>}

        <button type="submit" className="scan-page-button profile-save-button" disabled={saving}>
          <Check size={14} weight="bold" aria-hidden="true" />
          {saving ? "saving..." : "save profile"}
        </button>
      </form>
    </section>
  );
}

import { useEffect, useState } from "react";
import {
  ArrowCounterClockwise,
  ArrowSquareOut,
  Bell,
  CaretDown,
  CaretUp,
  Check,
  Crosshair,
  Plus,
  Ruler,
  Scales,
  Scan,
  Sparkle,
  UserPlus,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { cellMatchesRecommendedSize } from "../lib/chrome-bridge.js";
import { formatMoney } from "../lib/hunter.js";
import { t } from "../lib/settings.js";
import { safeExternalHttpUrl } from "../lib/url-safety.js";

export function ScanTab({
  lang = "en",
  currency = "eur",
  commands,
  stylistPicks = [],
  scanning = false,
  autoScanEnabled = false,
  overlayMode = null,
  hasResettableState = false,
  scanError = "",
  captureError = "",
  showResultsSection = false,
  scrapedData = null,
  baseAvatarUrl = "",
  tryOnLoading = false,
  tryOnImageUrl = null,
  sizeGuideImage = null,
  sizingLoading = false,
  sizingResult = null,
  chartExpanded = true,
  similarDuplicates = [],
  wardrobeComplements = [],
  comparing = false,
  compareRan = false,
  compareResults = [],
  compareStats = [],
  compareError = "",
  watchedCurrentScan = false,
  canSaveToVault = false,
  garmentVerdict = null,
  savingToVault = false,
  isInWardrobe = false,
  vaultError = "",
  onScanPage,
  onTogglePick,
  onToggleAutoScan,
  onResetScan,
  onToggleChartExpanded,
  onClearSizeGuideImage,
  onCompare,
  onWatch,
  onSaveToVault,
  onApplyComplement,
  onOpenRoom,
  onOpenSettings,
}) {
  const hasAvatarStage = Boolean(tryOnLoading || tryOnImageUrl || baseAvatarUrl);
  const hasProductImage = Boolean(scrapedData?.imageUrl);
  const [stageView, setStageView] = useState("avatar");

  useEffect(() => {
    setStageView("avatar");
  }, [scrapedData?.imageUrl, tryOnImageUrl]);

  const showAvatarInStage = hasAvatarStage && (stageView !== "piece" || !hasProductImage);

  return (
    <section aria-label={t(lang, "nav.scan")} className="space-y-4">
      {stylistPicks.length > 0 && (
        <button
          type="button"
          onClick={onOpenRoom}
          className="archive-btn w-full flex items-center justify-between gap-2 border-b border-success/40 pb-2.5 text-left cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-success">
            <Sparkle size={12} weight="fill" aria-hidden="true" />
            {stylistPicks.length} {t(lang, stylistPicks.length === 1 ? "scan.stylistPick" : "scan.stylistPicks")}
          </span>
          <span className="font-mono text-[11px] text-muted">{t(lang, "scan.view")}</span>
        </button>
      )}

      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={onScanPage}
            disabled={scanning}
            title={`${t(lang, "settings.cmdScanPage")} (${commands.scanPage})`}
            className="archive-cta inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-none bg-primary text-primary-foreground border border-primary h-10 px-3 text-[12.5px] font-medium hover:opacity-88 disabled:opacity-45 disabled:cursor-wait focus-visible:outline-none cursor-pointer"
          >
            <Scan size={15} aria-hidden="true" />
            <span>{scanning ? t(lang, "scan.scanning") : t(lang, "scan.scan")}</span>
          </button>
          <button
            type="button"
            onClick={onTogglePick}
            title={`${t(lang, "settings.cmdPickGarment")} (${commands.pickGarment})`}
            className={`inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-none border h-10 px-3 text-[12.5px] font-medium focus-visible:outline-none focus-visible:border-foreground cursor-pointer ${
              overlayMode === "pick_garment"
                ? "archive-cta bg-primary text-primary-foreground border-primary"
                : "archive-btn bg-surface/70 text-foreground border-border"
            }`}
          >
            <Crosshair size={15} aria-hidden="true" />
            <span>{overlayMode === "pick_garment" ? t(lang, "scan.cancel") : t(lang, "scan.pick")}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <label className="inline-flex items-center gap-2 text-[12px] text-muted hover:text-foreground transition-colors cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoScanEnabled}
              onChange={onToggleAutoScan}
              className="archive-check"
            />
            <span>{t(lang, "scan.autoScan")}</span>
          </label>
          {hasResettableState && (
            <button
              type="button"
              onClick={onResetScan}
              title={t(lang, "scan.reset")}
              className="inline-flex items-center gap-1 font-mono text-[11px] text-muted hover:text-foreground transition-colors cursor-pointer"
            >
              <ArrowCounterClockwise size={12} aria-hidden="true" />
              {t(lang, "scan.reset")}
            </button>
          )}
        </div>
      </div>

      {overlayMode && (
        <p
          role="status"
          className="font-mono border-l-2 border-foreground pl-3 py-1 text-[11.5px] text-foreground"
        >
          {t(lang, "scan.pickHint")}
        </p>
      )}
      {scanError && (
        <p className="font-mono text-[12px] text-destructive" role="alert">
          {scanError}
        </p>
      )}
      {captureError && captureError !== scanError && (
        <p className="font-mono text-[12px] text-destructive" role="alert">
          {captureError}
        </p>
      )}

      {!showResultsSection && !scanError && !captureError && !overlayMode && (
        <div className="pt-1">
          <div className="archive-frame px-5 py-8 flex flex-col items-center justify-center text-center gap-3.5">
            <div className="relative h-11 w-11 flex items-center justify-center text-foreground/45" aria-hidden="true">
              <span className="absolute top-0 left-0 h-2.5 w-2.5 border-t-[1.5px] border-l-[1.5px] border-current" />
              <span className="absolute top-0 right-0 h-2.5 w-2.5 border-t-[1.5px] border-r-[1.5px] border-current" />
              <span className="absolute bottom-0 left-0 h-2.5 w-2.5 border-b-[1.5px] border-l-[1.5px] border-current" />
              <span className="absolute bottom-0 right-0 h-2.5 w-2.5 border-b-[1.5px] border-r-[1.5px] border-current" />
              <span className="h-1 w-1 bg-stamp" />
              <span className="absolute top-2.5 right-3 h-[2px] w-[2px] bg-foreground/30" />
              <span className="absolute bottom-3 left-2.5 h-[2px] w-[2px] bg-foreground/25" />
            </div>
            <p className="m-0 max-w-[24ch] text-[12.5px] leading-relaxed text-muted">
              {t(lang, "scan.empty")}
            </p>
            {(commands?.scanPage !== "off" || commands?.pickGarment !== "off") && (
              <div className="pt-3 border-t border-dashed border-border/80 w-full flex items-center justify-center gap-4 font-mono text-[10px] text-muted/80">
                {commands?.scanPage && commands.scanPage !== "off" && (
                  <span>
                    <kbd className="text-foreground/85">{commands.scanPage}</kbd> · {t(lang, "scan.scan")}
                  </span>
                )}
                {commands?.pickGarment && commands.pickGarment !== "off" && (
                  <span>
                    <kbd className="text-foreground/85">{commands.pickGarment}</kbd> · {t(lang, "scan.pick")}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {scrapedData && (
        <article className="pt-3.5 border-t border-dashed border-border/80 flex flex-col gap-3">
          {showAvatarInStage ? (
            <div
              aria-busy={tryOnLoading || undefined}
              aria-live={tryOnLoading ? "polite" : undefined}
              className="archive-frame w-full aspect-[3/4] max-h-[340px] overflow-hidden flex items-center justify-center"
            >
              {hasProductImage && (
                <div
                  data-scan-stage-toggle
                  className="archive-rail absolute top-2 right-2 z-10 backdrop-blur-sm"
                  role="group"
                  aria-label="preview mode"
                >
                  <button
                    type="button"
                    aria-pressed={stageView !== "piece"}
                    onClick={() => setStageView("avatar")}
                    className="archive-rail-btn h-7 px-2 font-mono text-[10px]"
                  >
                    {t(lang, "scan.viewAvatar")}
                  </button>
                  <button
                    type="button"
                    aria-pressed={stageView === "piece"}
                    onClick={() => setStageView("piece")}
                    className="archive-rail-btn h-7 px-2 font-mono text-[10px]"
                  >
                    {t(lang, "scan.viewPiece")}
                  </button>
                </div>
              )}
              {tryOnLoading ? (
                <>
                  {baseAvatarUrl && (
                    <img
                      src={baseAvatarUrl}
                      alt=""
                      aria-hidden="true"
                      className="w-full h-full object-contain opacity-35"
                    />
                  )}
                  <div className="absolute inset-x-6 bottom-5 h-[2px] archive-scanline" />
                </>
              ) : (
                <img
                  src={tryOnImageUrl || baseAvatarUrl}
                  alt={scrapedData.title || "avatar preview"}
                  className="w-full h-full object-contain"
                />
              )}
            </div>
          ) : hasProductImage ? (
            <div className="archive-frame w-full aspect-[4/3] max-h-[260px] p-3 flex items-center justify-center overflow-hidden">
              {hasAvatarStage ? (
                <div
                  data-scan-stage-toggle
                  className="archive-rail absolute top-2 right-2 z-10 backdrop-blur-sm"
                  role="group"
                  aria-label="preview mode"
                >
                  <button
                    type="button"
                    aria-pressed={false}
                    onClick={() => setStageView("avatar")}
                    className="archive-rail-btn h-7 px-2 font-mono text-[10px]"
                  >
                    {t(lang, "scan.viewAvatar")}
                  </button>
                  <button
                    type="button"
                    aria-pressed={true}
                    onClick={() => setStageView("piece")}
                    className="archive-rail-btn h-7 px-2 font-mono text-[10px]"
                  >
                    {t(lang, "scan.viewPiece")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  aria-label={t(lang, "scan.addAvatarInProfile")}
                  title={t(lang, "scan.addAvatarInProfile")}
                  className="absolute bottom-2 right-2 z-10 inline-flex items-center gap-1.5 bg-surface/92 border border-border/80 backdrop-blur-sm px-2.5 h-7 font-mono text-[10px] text-muted hover:text-foreground hover:border-foreground transition-colors cursor-pointer"
                >
                  <UserPlus size={12} weight="regular" aria-hidden="true" />
                  <span>{t(lang, "scan.addAvatarInProfile")}</span>
                </button>
              )}
              <img
                src={scrapedData.imageUrl}
                alt={scrapedData.title || "scraped product"}
                className="max-w-full max-h-full object-contain mix-blend-multiply"
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label={t(lang, "scan.addAvatarInProfile")}
              title={t(lang, "scan.addAvatarInProfile")}
              className="archive-btn w-full border border-dashed border-border/90 bg-surface/65 hover:border-foreground px-3.5 py-2.5 flex items-center justify-between gap-2 text-muted hover:text-foreground transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2 font-mono text-[11px]">
                <UserPlus size={15} weight="regular" aria-hidden="true" />
                <span>{t(lang, "scan.addAvatarInProfile")}</span>
              </span>
              <span className="font-mono text-[10.5px] opacity-70">{t(lang, "nav.settings")} →</span>
            </button>
          )}

          <div className="flex flex-col gap-1">
            <h2 className="text-[13.5px] font-semibold leading-snug tracking-tight text-foreground line-clamp-2">
              {scrapedData.title || t(lang, "scan.untitled")}
            </h2>
            <div className="flex items-center flex-wrap gap-1.5 font-mono text-[10.5px] text-muted">
              {scrapedData.source && (
                <span>{scrapedData.source.replace(/^www\./i, "")}</span>
              )}
              {garmentVerdict?.status === "verifying" && (
                <span className="text-muted/85">· {t(lang, "scan.verifyingGarment")}</span>
              )}
              {garmentVerdict?.status === "allowed" && garmentVerdict.category && (
                <span className="border border-border/80 bg-surface-subtle/70 px-1.5 py-0.5 text-[9.5px] text-foreground leading-none">
                  {t(lang, `cat.${garmentVerdict.category}`)}
                </span>
              )}
            </div>
          </div>

          {garmentVerdict?.status === "rejected" && (
            <div
              role="alert"
              data-klozt-garment-rejected="true"
              className="flex items-start gap-2 border border-destructive/45 bg-destructive/10 px-3 py-2.5 font-mono text-[11px] leading-relaxed text-destructive"
            >
              <WarningCircle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>{garmentVerdict.message}</span>
            </div>
          )}
        </article>
      )}

      {showResultsSection && garmentVerdict?.status !== "rejected" && (
        <div className="space-y-4">
          <section aria-label="sizing analysis" className="space-y-3">
            {sizeGuideImage && (
              <figure className="m-0 space-y-1">
                <div className="overflow-hidden border border-border/80 archive-sheet">
                  <img
                    src={sizeGuideImage}
                    alt="captured size guide crop"
                    className="w-full max-h-40 object-contain"
                  />
                </div>
                <figcaption className="flex items-center justify-between gap-2 font-mono text-[10px] text-muted">
                  <span>{t(lang, "scan.croppedChart")}</span>
                  <button
                    type="button"
                    onClick={onClearSizeGuideImage}
                    className="inline-flex items-center gap-0.5 text-muted hover:text-foreground cursor-pointer"
                  >
                    <X size={10} aria-hidden="true" /> {t(lang, "scan.clear")}
                  </button>
                </figcaption>
              </figure>
            )}

            {scrapedData && (
              <div className="archive-tag px-3 py-2.5 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] text-muted shrink-0">
                  <span className="h-1.5 w-1.5 bg-stamp shrink-0" aria-hidden="true" />
                  {t(lang, "scan.recommendedSize")}
                </span>
                {sizingLoading ? (
                  <span
                    aria-busy="true"
                    className="inline-block h-1.5 w-12 archive-scanline"
                  />
                ) : sizingResult?.recommendedSize ? (
                  <span className="inline-flex items-center gap-2 min-w-0">
                    {sizingResult.fitReason && (
                      <span className="font-mono text-[10px] text-muted truncate">
                        {sizingResult.fitReason}
                      </span>
                    )}
                    <span className="font-mono bg-primary text-primary-foreground px-2.5 py-0.5 text-[12px] font-bold tracking-tight shrink-0">
                      {sizingResult.recommendedSize}
                    </span>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="font-mono text-[10.5px] text-foreground underline underline-offset-4 decoration-border hover:decoration-foreground transition-colors cursor-pointer"
                  >
                    {t(lang, "scan.addMeasurements")}
                  </button>
                )}
              </div>
            )}

            {scrapedData && (scrapedData.sizeChart || scrapedData.sizeChartImageUrl || scrapedData.availableSizes?.length > 0) && (
              <div className="border-t border-border/70 pt-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <Ruler size={13} className="shrink-0 text-muted" aria-hidden="true" />
                    <span className="font-mono text-[11px] text-foreground shrink-0">
                      {t(lang, "scan.sizeChart")}
                    </span>
                  </span>
                </div>

                {scrapedData.availableSizes?.length > 0 && (
                  <div className="flex flex-wrap gap-1 max-h-28 overflow-y-auto pr-0.5">
                    {scrapedData.availableSizes.map((sz) => {
                      const isPick = cellMatchesRecommendedSize(sz, sizingResult?.recommendedSize);
                      return (
                        <span
                          key={sz}
                          className={`font-mono border px-1.5 py-0.5 text-[10px] ${
                            isPick
                              ? "bg-primary text-primary-foreground border-primary font-bold"
                              : "border-border/70 text-foreground"
                          }`}
                        >
                          {sz}
                        </span>
                      );
                    })}
                  </div>
                )}

                {((scrapedData.sizeChart?.headers?.length > 0 && scrapedData.sizeChart?.rows?.length > 0)
                  || (scrapedData.sizeChartImageUrl && !sizeGuideImage)) && (
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={onToggleChartExpanded}
                      aria-expanded={chartExpanded}
                      className="inline-flex items-center gap-1 font-mono text-[10.5px] text-muted hover:text-foreground transition-colors cursor-pointer"
                    >
                      <span>{chartExpanded ? t(lang, "scan.lessDetails") : t(lang, "scan.moreDetails")}</span>
                      {chartExpanded ? (
                        <CaretUp size={11} aria-hidden="true" />
                      ) : (
                        <CaretDown size={11} aria-hidden="true" />
                      )}
                    </button>

                    {chartExpanded && (
                      <div className="space-y-2">
                        {scrapedData.sizeChartImageUrl && !sizeGuideImage && (
                          <div className="overflow-hidden border border-border/80 archive-sheet">
                            <img
                              src={scrapedData.sizeChartImageUrl}
                              alt="auto-detected size chart from page"
                              className="w-full max-h-40 object-contain"
                            />
                          </div>
                        )}

                        {scrapedData.sizeChart?.headers?.length > 0 && scrapedData.sizeChart?.rows?.length > 0 && (
                          <div className="max-h-56 overflow-auto border border-border/70 archive-sheet">
                            <table className="w-full border-collapse text-left font-mono text-[10px]">
                              <thead className="sticky top-0 bg-surface-subtle border-b border-border/70">
                                <tr>
                                  {scrapedData.sizeChart.headers.map((header, idx) => (
                                    <th
                                      key={`${header}-${idx}`}
                                      className="px-2 py-1 font-semibold text-muted whitespace-nowrap"
                                    >
                                      {header}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-border/50">
                                {scrapedData.sizeChart.rows.map((row, rowIdx) => {
                                  const rowHighlighted = row.some((cell, cellIdx) =>
                                    cellMatchesRecommendedSize(
                                      cell,
                                      sizingResult?.recommendedSize,
                                      scrapedData.sizeChart.headers[cellIdx] || "",
                                    ),
                                  );
                                  return (
                                    <tr
                                      key={rowIdx}
                                      className={
                                        rowHighlighted
                                          ? "bg-primary/10 text-foreground font-bold"
                                          : "text-foreground/90"
                                      }
                                    >
                                      {row.map((cell, cellIdx) => (
                                        <td key={cellIdx} className="px-2 py-1 whitespace-nowrap">
                                          {cell}
                                        </td>
                                      ))}
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

          {scrapedData && (similarDuplicates.length > 0 || wardrobeComplements.length > 0) && (
            <div className="border-t border-border/70 pt-3 space-y-2">
              {similarDuplicates.length > 0 && (
                <button
                  type="button"
                  onClick={onOpenRoom}
                  className="w-full flex items-center justify-between gap-2 text-left font-mono text-[10.5px] text-muted hover:text-foreground cursor-pointer"
                >
                  <span className="truncate">
                    {t(lang, "scan.wardrobeDuplicate")} · {similarDuplicates[0].item.title}
                  </span>
                  <span className="shrink-0">{t(lang, "nav.klozt")} →</span>
                </button>
              )}
              {wardrobeComplements.length > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10.5px] text-muted shrink-0">
                    {t(lang, "scan.wardrobePairs")}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {wardrobeComplements.map(({ item }) => {
                      const thumb = item.garmentImageUrl || item.tryOnImageUrl;
                      if (!thumb) return null;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          title={item.title}
                          onClick={() => onApplyComplement({ imageUrl: thumb, title: item.title })}
                          className="w-8 h-10 border border-border/80 bg-surface overflow-hidden hover:border-foreground cursor-pointer"
                        >
                          <img src={thumb} alt={item.title} className="w-full h-full object-cover" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {canSaveToVault && (
            <div className="flex items-center gap-2 pt-1 border-t border-border/70">
              <button
                type="button"
                onClick={onSaveToVault}
                disabled={savingToVault || isInWardrobe}
                className={`mt-2 flex-1 inline-flex items-center justify-center gap-2 border h-10 px-4 text-[13px] font-medium disabled:cursor-default cursor-pointer ${
                  isInWardrobe
                    ? "border-border text-muted"
                    : "archive-cta bg-primary text-primary-foreground border-primary hover:opacity-88"
                }`}
              >
                {isInWardrobe ? (
                  <>
                    <Check size={15} weight="bold" aria-hidden="true" /> {t(lang, "scan.saved")}
                  </>
                ) : (
                  <>
                    <Plus size={15} weight="bold" aria-hidden="true" />
                    {savingToVault ? t(lang, "scan.saving") : t(lang, "scan.saveToVault")}
                  </>
                )}
              </button>
              {isInWardrobe && (
                <button
                  type="button"
                  onClick={onOpenRoom}
                  className="mt-2 archive-btn border border-border h-10 px-3.5 text-[12.5px] font-medium text-foreground cursor-pointer"
                >
                  {t(lang, "nav.klozt")} →
                </button>
              )}
            </div>
          )}

          {vaultError && (
            <p className="m-0 font-mono text-[11px] text-destructive" role="alert">
              {vaultError}
            </p>
          )}

          {scrapedData?.title && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={comparing}
                  onClick={onCompare}
                  className="archive-btn inline-flex items-center justify-center gap-1.5 border border-border h-9 px-2.5 text-[12px] font-medium text-foreground disabled:opacity-45 cursor-pointer"
                >
                  <Scales size={13} className="shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    {comparing ? t(lang, "scan.comparing") : t(lang, "scan.compare")}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={watchedCurrentScan}
                  onClick={onWatch}
                  className={`inline-flex items-center justify-center gap-1.5 border h-9 px-2.5 text-[12px] font-medium cursor-pointer disabled:cursor-default ${
                    watchedCurrentScan
                      ? "border-border text-muted"
                      : "archive-btn border-border text-foreground"
                  }`}
                >
                  {watchedCurrentScan ? (
                    <Check size={13} weight="bold" className="shrink-0" aria-hidden="true" />
                  ) : (
                    <Bell size={13} className="shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">
                    {watchedCurrentScan ? t(lang, "scan.watching") : t(lang, "scan.watch")}
                  </span>
                </button>
              </div>

              {compareError && (
                <p className="m-0 font-mono text-[11px] text-destructive" role="alert">
                  {compareError}
                </p>
              )}

              {compareRan && !comparing && !compareError && (
                <div className="space-y-1.5">
                  {compareResults.slice(0, 3).map((offer) => {
                    const priceLabel = offer.normalizedPrice != null
                      ? formatMoney(offer.normalizedPrice, offer.normalizedCurrency || currency)
                      : offer.priceText;
                    const savingsLabel = offer.savings != null && offer.savings >= 1
                      ? ` (−${formatMoney(offer.savings, offer.normalizedCurrency || currency)})`
                      : "";
                    const safeOfferUrl = safeExternalHttpUrl(offer.url);
                    if (!safeOfferUrl) return null;
                    return (
                      <a
                        key={safeOfferUrl}
                        href={safeOfferUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between gap-2 border border-border/80 bg-surface/60 px-2.5 py-1.5 hover:border-foreground transition-colors"
                      >
                        <span className="inline-flex items-center gap-1.5 min-w-0 font-mono text-[11px] text-foreground">
                          <span className="truncate">
                            {offer.store}{priceLabel ? ` · ${priceLabel}${savingsLabel}` : ""}
                          </span>
                          {offer.isLowest && (
                            <span className="shrink-0 bg-stamp text-stamp-foreground px-1 py-0.2 text-[9px] font-bold">
                              {t(lang, "search.lowest")}
                            </span>
                          )}
                        </span>
                        <ArrowSquareOut size={11} className="shrink-0 text-muted" aria-hidden="true" />
                      </a>
                    );
                  })}

                  {compareStats.filter((s) => s.status === "needs_action" && safeExternalHttpUrl(s.url)).map((stat) => (
                    <a
                      key={stat.store}
                      href={safeExternalHttpUrl(stat.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between gap-2 border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 font-mono text-[10.5px] text-destructive"
                    >
                      <span className="inline-flex items-center gap-1 min-w-0 truncate">
                        <WarningCircle size={11} className="shrink-0" aria-hidden="true" />
                        {stat.store}: {stat.gate === "captcha" ? t(lang, "search.needsCaptcha") : t(lang, "search.needsAction")}
                      </span>
                      <ArrowSquareOut size={11} className="shrink-0" aria-hidden="true" />
                    </a>
                  ))}

                  {compareResults.length === 0 && !compareStats.some((s) => s.status === "needs_action") && (
                    <p className="m-0 font-mono text-[10.5px] text-muted">
                      {t(lang, "scan.compareEmpty")}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

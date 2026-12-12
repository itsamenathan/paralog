"use client";

import { DATE_PATTERN } from "@/lib/iso-date";
import { useRef } from "react";
import type { DayPhoto } from "@/lib/day-activity-types";
import { displayDate, fromIso } from "@/components/widgets/date-utils";
import { immichImageUrl } from "@/components/widgets/day-photos-widget";
import { photoLocationLabel } from "@/lib/photo-location";
import { daySearch, immichSearchHref, photoLocationSearch } from "@/lib/immich-search";

const shortDate = (value: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(fromIso(value));

export function PhotoLightbox({
  photo,
  photos,
  selected,
  loadedPhotoId,
  onLoaded,
  onClose,
  onMove,
}: {
  photo: DayPhoto;
  photos: DayPhoto[];
  selected: string;
  loadedPhotoId: string | null;
  onLoaded: (id: string) => void;
  onClose: () => void;
  onMove: (offset: number) => void;
}) {
  const swipeStart = useRef<number | null>(null);
  // Photos from other years carry their own date; the selected day is the fallback.
  const capturedDate = photo.capturedAt?.slice(0, 10);
  const takenOn = capturedDate && DATE_PATTERN.test(capturedDate) ? capturedDate : selected;
  const location = photo.location;
  const locationLabel = photoLocationLabel(location);
  return <div className="photo-lightbox-backdrop" role="presentation" onClick={onClose}>
    <section
      className="photo-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={`Large photo from ${displayDate(takenOn)}`}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        swipeStart.current = event.clientX;
      }}
      onPointerUp={(event) => {
        const start = swipeStart.current;
        swipeStart.current = null;
        if (start === null || photos.length < 2) return;
        const distance = event.clientX - start;
        if (Math.abs(distance) >= 48) onMove(distance < 0 ? 1 : -1);
      }}
      onPointerCancel={() => { swipeStart.current = null; }}
    >
      <button type="button" className="photo-lightbox-close" onClick={onClose} aria-label="Close photo">×</button>
      <img
        className={`photo-lightbox-image ${loadedPhotoId === photo.id ? "loaded" : ""}`}
        src={immichImageUrl(photo.id, "preview")}
        alt={`Photo from ${displayDate(takenOn)}`}
        decoding="async"
        draggable={false}
        onLoad={() => onLoaded(photo.id)}
      />
      <span className="photo-lightbox-position" aria-live="polite">
        <a
          href={immichSearchHref(daySearch(takenOn))}
          target="_blank"
          rel="noopener noreferrer"
          title="Photos from this day in Immich"
        ><time dateTime={takenOn}>{shortDate(takenOn)}</time></a>
        {location && locationLabel && <> · <a
          className="photo-lightbox-location"
          href={immichSearchHref(photoLocationSearch(location))}
          target="_blank"
          rel="noopener noreferrer"
          title="Photos from this place in Immich"
        >{locationLabel}</a></>}
        {photos.length > 1 && <> · {photos.findIndex((item) => item.id === photo.id) + 1} / {photos.length}</>}
      </span>
      {photos.length > 1 && <>
        <button type="button" className="photo-lightbox-nav previous" onClick={() => onMove(-1)} aria-label="Previous photo">←</button>
        <button type="button" className="photo-lightbox-nav next" onClick={() => onMove(1)} aria-label="Next photo">→</button>
      </>}
    </section>
  </div>;
}

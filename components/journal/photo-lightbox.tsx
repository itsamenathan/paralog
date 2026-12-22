"use client";

import { DATE_PATTERN } from "@/lib/iso-date";
import { useCallback, useEffect, useRef, useState } from "react";
import { useOverlay } from "@/components/use-overlay";
import type { DayPhoto } from "@/lib/day-activity-types";
import { displayDate, fromIso } from "@/components/widgets/date-utils";
import { immichImageUrl } from "@/components/widgets/day-photos-widget";
import { photoLocationLabel } from "@/lib/photo-location";
import { daySearch, immichSearchHref, photoLocationSearch } from "@/lib/immich-search";

const shortDate = (value: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(fromIso(value));

export function PhotoLightbox({
  initial,
  photos,
  selected,
  onClose,
}: {
  // The photo to open on, one of `photos`.
  initial: DayPhoto;
  photos: DayPhoto[];
  selected: string;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(() => Math.max(0, photos.findIndex((item) => item.id === initial.id)));
  const [loadedPhotoId, setLoadedPhotoId] = useState<string | null>(null);
  const photo = photos[index] ?? initial;
  const count = photos.length;
  const move = useCallback((offset: number) => {
    if (count > 1) setIndex((current) => (current + offset + count) % count);
  }, [count]);
  useOverlay(true, onClose, { modal: true });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      move(event.key === "ArrowLeft" ? -1 : 1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [move]);

  // Once a photo has been looked at for a moment, fetch the ones either side.
  useEffect(() => {
    if (count < 2) return;
    const timer = window.setTimeout(() => {
      for (const neighbour of new Set([(index - 1 + count) % count, (index + 1) % count])) {
        if (neighbour !== index) new Image().src = immichImageUrl(photos[neighbour].id, "preview");
      }
    }, 500);
    return () => window.clearTimeout(timer);
  }, [count, index, photos]);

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
        if (Math.abs(distance) >= 48) move(distance < 0 ? 1 : -1);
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
        onLoad={() => setLoadedPhotoId(photo.id)}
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
        {photos.length > 1 && <> · {index + 1} / {photos.length}</>}
      </span>
      {photos.length > 1 && <>
        <button type="button" className="photo-lightbox-nav previous" onClick={() => move(-1)} aria-label="Previous photo">←</button>
        <button type="button" className="photo-lightbox-nav next" onClick={() => move(1)} aria-label="Next photo">→</button>
      </>}
    </section>
  </div>;
}

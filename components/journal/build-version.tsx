import { buildInfo } from "@/lib/build-info";

export function BuildVersion({ className = "build-version" }: { className?: string }) {
  const info = buildInfo();
  if (!info) return null;
  return <p className={className}>
    {info.date && <>v{info.date} · </>}
    <a href={info.commitUrl} target="_blank" rel="noopener noreferrer">{info.shortSha}</a>
  </p>;
}

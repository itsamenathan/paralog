"use client";

import { useState } from "react";
import { useOverlay } from "@/components/use-overlay";
import { WidgetLayoutEditor } from "@/components/widgets/widget-layout-editor";
import { BuildVersion } from "./build-version";
import { NotificationPreferences } from "./notification-preferences";
import { frontMatterPropertyNames } from "@/lib/property-icons";
import { PropertyIconsEditor } from "./property-icons-editor";
import type { Settings } from "@/lib/settings-types";

export function SettingsDialog({
  settings,
  unsaved,
  online,
  propertyNames,
  onChange,
  onClose,
  onSave,
  onSignOut,
}: {
  // The draft being edited; `unsaved` when it differs from what is in force.
  settings: Settings;
  unsaved: boolean;
  online: boolean;
  propertyNames: string[];
  onChange: (settings: Settings) => void;
  onClose: () => void;
  // Resolves with what went wrong, or null once saved.
  onSave: () => Promise<string | null>;
  onSignOut: () => void;
}) {
  const [reindexState, setReindexState] = useState<"idle" | "running" | "done" | "error">("idle");
  const [reindexMessage, setReindexMessage] = useState("");

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setSaveError(null);
    const problem = await onSave();
    setSaving(false);
    if (problem) setSaveError(problem);
    else onClose();
  }

  async function reindex() {
    if (!online || reindexState === "running" || !window.confirm("Reindex from your Markdown files? Existing entries and attachments will not be changed, but dated Markdown files in the data directory that are not entries yet will be added.")) return;
    setReindexState("running");
    setReindexMessage("Reindexing…");
    try {
      const response = await fetch("/api/maintenance/reindex", { method: "POST" });
      if (!response.ok) throw new Error("Reindex failed");
      const result = await response.json();
      setReindexState("done");
      setReindexMessage(`Indexed ${result.entriesIndexed} ${result.entriesIndexed === 1 ? "entry" : "entries"} and discovered ${result.attachmentsDiscovered} ${result.attachmentsDiscovered === 1 ? "attachment" : "attachments"} in ${result.durationMs} ms.`);
    } catch {
      setReindexState("error");
      setReindexMessage("Could not reindex. Your journal files were not changed.");
    }
  }

  useOverlay(true, onClose, { modal: true });

  return <div className="modal-backdrop" role="presentation" onClick={onClose}>
    <section className="settings" role="dialog" aria-modal="true" aria-labelledby="settings-title" onClick={(event) => event.stopPropagation()}>
      <div className="settings-title"><div><p className="eyebrow">PREFERENCES</p><h2 id="settings-title">Journal settings</h2></div><button type="button" onClick={onClose} aria-label="Close settings">×</button></div>
      <label>Save format<small>Tokens: YYYY, MM, MMMM, DD, dddd. Existing files stay where they are.</small><input value={settings.saveFormat} onChange={(event) => onChange({ ...settings, saveFormat: event.target.value })} /></label>
      <label>New entry template<small>Use any Markdown you want as a starting point. Open it with a <code>---</code> block to give new entries properties, like <code>mood:</code> or <code>tags:</code>.</small><textarea value={settings.template} onChange={(event) => onChange({ ...settings, template: event.target.value })} /></label>
      <label>Start writing<small>Choose where the cursor goes when you open an entry.</small><select value={settings.entryCursorPlacement} onChange={(event) => onChange({ ...settings, entryCursorPlacement: event.target.value as Settings["entryCursorPlacement"] })}><option value="after-properties">After properties</option><option value="end">End of entry</option></select></label>
      <PropertyIconsEditor
        propertyIcons={settings.propertyIcons}
        propertyNames={[...propertyNames, ...frontMatterPropertyNames(settings.template)]}
        onChange={(propertyIcons) => onChange({ ...settings, propertyIcons })}
      />
      <WidgetLayoutEditor
        layout={settings.widgetLayout}
        widgetSettings={settings.widgetSettings}
        onLayoutChange={(widgetLayout) => onChange({ ...settings, widgetLayout })}
        onWidgetSettingsChange={(widgetSettings) => onChange({ ...settings, widgetSettings })}
      />
      <label className="toggle-setting"><input type="checkbox" checked={settings.autoSave} onChange={(event) => onChange({ ...settings, autoSave: event.target.checked })} /><span><b>Automatically save entries</b><small>Save after you pause typing. You can always save immediately with Ctrl+S or Cmd+S.</small></span></label>
      <label className="toggle-setting"><input type="checkbox" checked={settings.autoLocation} onChange={(event) => onChange({ ...settings, autoLocation: event.target.checked })} /><span><b>Add location to new entries</b><small>When you begin writing on an empty day, request your location and add the nearest city, state, and country to its metadata.</small></span></label>
      <label className="toggle-setting"><input type="checkbox" checked={settings.vimMode} onChange={(event) => onChange({ ...settings, vimMode: event.target.checked })} /><span><b>Vim keybindings</b><small>Enable Normal, Insert, and Visual modes in the Live Preview editor on desktop. Mobile always uses standard editing.</small></span></label>
      <NotificationPreferences settings={settings} onChange={onChange} />
      <section className="maintenance-settings">
        <div><p className="eyebrow">DATA MAINTENANCE</p><h3>Reindex</h3><p>Rescan the data directory: dated Markdown files are added as entries, and attachments, hashtags, and people are refreshed. Journal files and uploads are never modified.</p></div>
        <button type="button" disabled={!online || reindexState === "running"} onClick={() => void reindex()}>{reindexState === "running" ? "Reindexing…" : "Reindex"}</button>
        {reindexMessage && <p className={`maintenance-message ${reindexState}`} role="status">{reindexMessage}</p>}
      </section>
      <BuildVersion className="build-version settings-version" />
      {saveError ? <p className="settings-save-message error" role="alert">{saveError}</p> : unsaved && <p className="settings-save-message">Unsaved changes. They take effect when you save.</p>}
      <div className="settings-actions"><button className="text-button" type="button" onClick={onSignOut}>Sign out</button><button className="save-button" type="button" onClick={() => void save()} disabled={!online || saving}>{saving ? "Saving…" : "Save settings"}</button></div>
    </section>
  </div>;
}

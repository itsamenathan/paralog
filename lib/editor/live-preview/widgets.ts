import { EditorView, WidgetType } from "@codemirror/view";
import { renderPropertyIconSvg } from "../../icons/property-icon-nodes.ts";

export class PropertyIconWidget extends WidgetType {
  private property: string;
  private icon: string;
  private openPicker: (property: string) => void;

  constructor(property: string, icon: string, openPicker: (property: string) => void) {
    super();
    this.property = property;
    this.icon = icon;
    this.openPicker = openPicker;
  }
  // The callback is referentially stable, so identity is fully described by the row.
  eq(widget: PropertyIconWidget) {
    return widget.property === this.property && widget.icon === this.icon;
  }
  toDOM() {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cm-live-property-icon";
    button.dataset.property = this.property;
    button.tabIndex = -1;
    button.setAttribute("aria-label", `Change the ${this.property} property icon`);
    button.append(renderPropertyIconSvg(this.icon));
    // Front matter reverts to raw YAML once the cursor moves into it, which
    // would remove the very row being configured.
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", (event) => {
      event.preventDefault();
      this.openPicker(this.property);
    });
    return button;
  }
}

export class ImageWidget extends WidgetType {
  private src: string;
  private alt: string;
  // Shown under its own Markdown while that is being edited.
  private underSource: boolean;

  constructor(src: string, alt: string, underSource = false) {
    super();
    this.src = src;
    this.alt = alt;
    this.underSource = underSource;
  }
  eq(widget: ImageWidget) { return widget.src === this.src && widget.alt === this.alt && widget.underSource === this.underSource; }
  // Clicks on the picture under the source place the cursor, rather than being
  // swallowed by the widget.
  ignoreEvent() { return !this.underSource; }
  toDOM(view: EditorView) {
    const figure = document.createElement("figure");
    figure.className = this.underSource ? "cm-live-image cm-live-image-under-source" : "cm-live-image";
    const image = document.createElement("img");
    image.src = this.src;
    image.alt = this.alt;
    image.loading = "lazy";
    const scheduleMeasure = () => window.requestAnimationFrame(() => view.requestMeasure());
    image.addEventListener("load", scheduleMeasure, { once: true });
    image.addEventListener("error", scheduleMeasure, { once: true });
    if (image.complete) scheduleMeasure();
    figure.append(image);
    if (this.alt) {
      const caption = document.createElement("figcaption");
      caption.textContent = this.alt;
      figure.append(caption);
    }
    return figure;
  }
}

export type ListGutterMarker =
  | { kind: "bullet" }
  | { kind: "ordered"; label: string }
  | { kind: "task"; checked: boolean; checkboxPosition: number };

// A list item's indentation and marker, drawn as one fixed-width gutter so the
// item's wrapped rows can hang under its text. See listGutter in decorations.
export class ListGutterWidget extends WidgetType {
  private marker: ListGutterMarker;
  private indent: string;
  private width: string;

  constructor(marker: ListGutterMarker, indent: string, width: string) {
    super();
    this.marker = marker;
    this.indent = indent;
    this.width = width;
  }
  eq(widget: ListGutterWidget) {
    return widget.indent === this.indent && widget.width === this.width && JSON.stringify(widget.marker) === JSON.stringify(this.marker);
  }
  toDOM(view: EditorView) {
    const gutter = document.createElement("span");
    gutter.className = "cm-live-list-gutter";
    gutter.style.width = this.width;
    gutter.style.paddingLeft = this.indent;
    const marker = this.marker;
    if (marker.kind === "task") {
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "cm-live-task-checkbox";
      checkbox.checked = marker.checked;
      checkbox.tabIndex = -1;
      checkbox.setAttribute("aria-label", marker.checked ? "Mark task incomplete" : "Mark task complete");
      checkbox.addEventListener("mousedown", (event) => event.preventDefault());
      checkbox.addEventListener("click", (event) => {
        event.preventDefault();
        view.dispatch({ changes: { from: marker.checkboxPosition, to: marker.checkboxPosition + 1, insert: marker.checked ? " " : "x" } });
        view.focus();
      });
      gutter.append(checkbox);
    } else {
      const label = document.createElement("span");
      label.className = marker.kind === "bullet" ? "cm-live-bullet" : "cm-live-list-number";
      label.textContent = marker.kind === "bullet" ? "•" : marker.label;
      gutter.append(label);
    }
    return gutter;
  }
}

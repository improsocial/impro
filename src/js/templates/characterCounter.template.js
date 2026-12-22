import { html } from "/js/lib/lit-html.js";
import { classnames } from "/js/utils.js";

export function characterCounterTemplate({ count, max }) {
  const percentage = Math.min(Math.round((count / max) * 100), 100);
  return html`<div
    class=${classnames("character-counter", { overflow: count > max })}
  >
    <span class="character-counter-text" aria-label="Characters remaining"
      >${max - count}</span
    >
    <div class="character-counter-indicator">
      <div
        class="character-counter-indicator-bar"
        style="height: ${percentage}%"
      ></div>
    </div>
  </div>`;
}

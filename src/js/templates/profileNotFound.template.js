import { html } from "/js/lib/lit-html.js";
import { ApiError } from "/js/api.js";
import { tryAgainButtonTemplate } from "/js/templates/tryAgainButton.template.js";

export function isProfileNotFoundError(error) {
  return error instanceof ApiError && error.status === 400;
}

function getProfileNotFoundMessage(error) {
  if (error.data.message === "Error: actor must be a valid did or a handle")
    return "Invalid handle";
  if (error.data.error === "AccountTakedown")
    return "Account has been suspended";
  if (error.data.error === "AccountDeactivated")
    return "Account is deactivated";
  return "Profile not found";
}

export function profileNotFoundTemplate({ error }) {
  return html`<div class="error-state" data-testid="profile-not-found">
    <h3>Not Found</h3>
    <div>${getProfileNotFoundMessage(error)}</div>
    ${tryAgainButtonTemplate()}
  </div>`;
}

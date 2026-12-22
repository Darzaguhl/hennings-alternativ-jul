// opptre.html: someone who wants to perform. Sent to the public form endpoint, which puts it in the artist list for
// the people who run the arrangement. Nothing here is a login or keeps anything.
const API_BASE_URL = window.API_BASE_URL;

const formEl = document.getElementById("artist-form");
const submitButton = document.getElementById("artist-submit");
const errorEl = document.getElementById("artist-error");
const doneEl = document.getElementById("artist-done");

const value = (id) => document.getElementById(id).value.trim();
const checked = (id) => document.getElementById(id).checked;

// The first field-specific message from the backend (DRF: {field: ["message"]}), else its detail.
const firstMessage = (body) => {
  if (!body || typeof body !== "object") return "";
  if (typeof body.detail === "string") return body.detail;
  for (const messages of Object.values(body)) {
    if (Array.isArray(messages) && typeof messages[0] === "string") return messages[0];
  }
  return "";
};

formEl?.addEventListener("submit", async (event) => {
  event.preventDefault();
  errorEl.hidden = true;
  submitButton.disabled = true;
  submitButton.textContent = "Sender …";

  try {
    const response = await fetch(`${API_BASE_URL}/api/public/artist-application/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: value("artist-name"),
        contact_name: value("artist-contact"),
        email: value("artist-email"),
        phone: value("artist-phone"),
        genre: value("artist-genre"),
        members: value("artist-members") || null,
        description: value("artist-description"),
        links: value("artist-links"),
        preferred_days: value("artist-days"),
        technical_needs: value("artist-technical"),
        fee: value("artist-fee"),
        needs_hotel: checked("artist-hotel"),
        consent: checked("artist-consent"),
        website: value("artist-website"),
      }),
    });
    const body = await response.json().catch(() => ({}));

    if (response.status === 429) {
      throw new Error("Det har kommet mange meldinger nå. Prøv igjen senere, eller send en e-post til post@alternativjul.no.");
    }
    if (!response.ok) throw new Error(firstMessage(body) || "Kunne ikke sende. Prøv igjen, eller send en e-post til post@alternativjul.no.");

    formEl.hidden = true;
    doneEl.textContent = "Takk! Vi har fått henvendelsen og tar kontakt.";
    doneEl.hidden = false;
  } catch (err) {
    console.error("Error sending artist application", err);
    errorEl.textContent = err.message || "Noe gikk galt. Prøv igjen.";
    errorEl.hidden = false;
    submitButton.disabled = false;
    submitButton.textContent = "Send";
  }
});

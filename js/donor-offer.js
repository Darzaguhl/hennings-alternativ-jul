// gi-gave.html: someone offers a gift. Sent to the public form endpoint, which puts it in the donor inbox
// («Henvendelser») for the people who run the arrangement. Nothing here is a login or keeps anything.
const API_BASE_URL = window.API_BASE_URL;

const formEl = document.getElementById("donor-offer-form");
const submitButton = document.getElementById("donor-offer-submit");
const statusEl = document.getElementById("donor-offer-status");
const errorEl = document.getElementById("donor-offer-error");
const doneEl = document.getElementById("donor-offer-done");

const value = (id) => document.getElementById(id).value.trim();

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
  statusEl.textContent = "";
  submitButton.disabled = true;
  submitButton.textContent = "Sender …";

  try {
    const response = await fetch(`${API_BASE_URL}/api/public/donor-offer/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: value("offer-name"),
        email: value("offer-email"),
        organisation: value("offer-organisation"),
        phone: value("offer-phone"),
        what: value("offer-what"),
        consent: document.getElementById("offer-consent").checked,
        website: value("offer-website"),
      }),
    });
    const body = await response.json().catch(() => ({}));

    if (response.status === 429) {
      throw new Error("Det har kommet mange meldinger nå. Prøv igjen senere, eller send en e-post til post@alternativjul.no.");
    }
    if (!response.ok) throw new Error(firstMessage(body) || "Kunne ikke sende. Prøv igjen, eller send en e-post til post@alternativjul.no.");

    formEl.hidden = true;
    doneEl.textContent = "Takk! Vi har fått meldingen din og tar kontakt.";
    doneEl.hidden = false;
  } catch (err) {
    console.error("Error sending donor offer", err);
    errorEl.textContent = err.message || "Noe gikk galt. Prøv igjen.";
    errorEl.hidden = false;
    submitButton.disabled = false;
    submitButton.textContent = "Send";
  }
});

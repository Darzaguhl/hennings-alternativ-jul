// Volunteer signup form (#frivillig): fetches the current event's vakter
// (shifts) and its oppgave slots (which oppgave is offered on which vakt,
// with how much room) from the public API, lets a visitor open a vakt and
// tick the oppgaver they'll do on it, register with just an email, and
// sign up for each chosen combination in one go. No password -- volunteers
// don't need one.
//
// API base URL comes from js/config.js (window.API_BASE_URL), which Render
// generates per-environment at deploy time — see the Build Command in the
// Render static site settings. Falls back to config.js's committed default
// (preprod) for local dev.
const API_BASE_URL = window.API_BASE_URL;

const loadingEl = document.getElementById("signup-loading");
const errorEl = document.getElementById("signup-error");
const closedEl = document.getElementById("signup-closed");
const formEl = document.getElementById("signup-form");
const vakterEl = document.getElementById("signup-vakter");
const submitButton = document.getElementById("signup-submit");
const statusEl = document.getElementById("signup-status");

const loginToggleBtn = document.getElementById("login-toggle-btn");
const loginBox = document.getElementById("login-box");
const loginEmailInput = document.getElementById("login-email");
const loginPasswordInput = document.getElementById("login-password");
const loginSubmitBtn = document.getElementById("login-submit");
const loginStatusEl = document.getElementById("login-status");
const participationYearsEl = document.getElementById("signup-participation-years");

const x1Checkbox = document.getElementById("signup-x1-checkbox");
const x1Option = document.getElementById("x1-option");
const x1ReasonEl = document.getElementById("x1-reason");

// Set once a returning volunteer logs in (see the login handler below) --
// in-memory only, never persisted to localStorage/sessionStorage, since
// this is a one-shot form-fill page rather than a maintained session.
// currentEventId is captured from loadEvent() so the X1 signup POST (which
// needs an event id, not just the shift ids) has something to send.
let isLoggedIn = false;
let authAccessToken = null;
let loggedInUserId = null;
let currentEventId = null;

const formatOpenDate = (isoString) =>
  new Date(isoString).toLocaleDateString("no-NO", { day: "numeric", month: "long", year: "numeric" });

const signupClosedMessage = (event) => {
  const now = new Date();
  if (event.signup_opens_at && now < new Date(event.signup_opens_at)) {
    return `Påmeldingen åpner ${formatOpenDate(event.signup_opens_at)}. Sjekk tilbake da!`;
  }
  if (event.signup_closes_at && now > new Date(event.signup_closes_at)) {
    return "Påmeldingen er dessverre stengt for i år.";
  }
  return "Påmeldingen er ikke åpen akkurat nå.";
};

const formatTimeRange = (shift) => `${shift.start_time.slice(0, 5)}–${shift.end_time.slice(0, 5)}`;
const formatDate = (isoDate) => {
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString("no-NO", { day: "numeric", month: "long" });
};

// Groups shifts by phase -- purely a display grouping, unrelated to any
// backend concept (the old Shift.phase field is gone; compatibility
// between a vakt and an oppgave is now just "does a slot exist for this
// pair"). Falls back to a catch-all group for dates outside the usual Dec
// 20-29 window, so next year's event still renders sensibly if dates shift.
const VAKT_PHASES = [
  { label: "Oppsett", from: 20, to: 22 },
  { label: "Siste innspurt", from: 23, to: 23 },
  { label: "Julaften", from: 24, to: 24 },
  { label: "Juledagene", from: 25, to: 26 },
  { label: "Rydding & tilbakelevering", from: 27, to: 29 },
];

const phaseForShift = (shift) => {
  const day = Number(shift.date.split("-")[2]);
  const phase = VAKT_PHASES.find((p) => day >= p.from && day <= p.to);
  return phase ? phase.label : "Andre vakter";
};

// Mirrors the backend's signup validation (OppgaveSlotViewSet.signup) so an
// impossible choice greys out live, with a reason, instead of only failing
// after you submit. The numbers are the event's own rules (set on the admin
// dashboard); the fallbacks are the long-standing values, for a backend that
// doesn't send them yet. null means "no limit".
let rules = { maxOppgaver: null, maxConsecutive: 2, x1Min: 3, x1MinCore: 2, x1First: 5, x1Last: 10 };

const readRules = (event) => {
  const value = (key, fallback) => (key in event ? event[key] : fallback);
  rules = {
    maxOppgaver: value("max_oppgaver_per_vakt", null),
    maxConsecutive: value("max_consecutive_shifts", 2),
    x1Min: value("x1_min_shifts", 3),
    x1MinCore: value("x1_min_core_shifts", 2),
    x1First: value("x1_core_first", 5),
    x1Last: value("x1_core_last", 10),
  };
};

const NUMBER_WORDS = ["null", "én", "to", "tre", "fire", "fem", "seks", "sju", "åtte", "ni", "ti"];
const numberWord = (n) => NUMBER_WORDS[n] || String(n);

let shiftsById = {};
let orderedShiftIds = [];
// [idA, idB] string pairs an admin has declared can't be combined -- not
// computed from start/end times. An earlier version of this file computed
// real time overlap instead, which incorrectly also blocked vakt 5+6 and
// 8+9 (which genuinely overlap but aren't forbidden) -- see the backend's
// ShiftConflict model docstring for why that's not a rule that generalizes
// from the two named pairs (vakt 6+7, 9+10).
let conflictPairs = [];

const shiftsConflict = (idA, idB) =>
  conflictPairs.some(([a, b]) => (a === idA && b === idB) || (a === idB && b === idA));

const wouldExceedRun = (candidateId, checkedIds) => {
  const limit = rules.maxConsecutive;
  const index = orderedShiftIds.indexOf(candidateId);
  if (!limit || index === -1) return false;
  const simulated = new Set(checkedIds);
  simulated.add(candidateId);
  const run = limit + 1; // the shortest run that breaks the rule
  for (let start = index - limit; start <= index; start += 1) {
    if (start < 0 || start + run > orderedShiftIds.length) continue;
    if (orderedShiftIds.slice(start, start + run).every((id) => simulated.has(id))) return true;
  }
  return false;
};

// The explanatory text on the page says what the rules currently are.
const setRuleText = (id, text) => {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
};

const renderRuleTexts = (shifts, conflicts, hasFlexible) => {
  const { maxOppgaver, maxConsecutive, x1Min, x1MinCore, x1First, x1Last } = rules;

  const limitText = maxOppgaver
    ? `Du kan velge inntil ${numberWord(maxOppgaver)} ${maxOppgaver === 1 ? "oppgave" : "oppgaver"} på hver vakt.`
    : "Velg de oppgavene du kan tenke deg, og på hvilke vakter.";
  const flexibleText = hasFlexible
    ? " Er du ikke kresen på en vakt, kan du i stedet velge «Hva som helst» — da får du en oppgave når du møter opp."
    : "";
  setRuleText("signup-intro-text", `Åpne en vakt og velg oppgaver. ${limitText}${flexibleText}`);
  setRuleText("rule-oppgaver", limitText + flexibleText);

  setRuleText(
    "rule-consecutive",
    !maxConsecutive
      ? ""
      : `Av hensyn til din egen velvære er det ikke mulig å melde seg på ${
          maxConsecutive === 2 ? "tre sammenhengende vakter" : `mer enn ${numberWord(maxConsecutive)} vakter på rad`
        }.`
  );

  const titles = Object.fromEntries(shifts.map((shift) => [shift.id, shift.title]));
  const pairs = conflicts
    .filter((c) => titles[c.shift_a] && titles[c.shift_b])
    .map((c) => `både ${titles[c.shift_a]} og ${titles[c.shift_b]}`);
  setRuleText(
    "rule-conflicts",
    pairs.length ? `Det er ikke mulig å ta ${pairs.join(", eller ")} — det gir for lite hvile.` : ""
  );

  const core = x1MinCore ? `, hvorav minst ${numberWord(x1MinCore)} av dem fra vakt ${x1First}–${x1Last}` : "";
  const x1Text = `Krever påmelding på minst ${numberWord(x1Min)} andre vakter${core}.`;
  setRuleText("rule-x1", x1Text);
  setRuleText("x1-requirement", x1Text);
};

const vaktCards = () => Array.from(vakterEl.querySelectorAll(".signup-vakt"));
const boxesIn = (card) => Array.from(card.querySelectorAll("input.vakt-checkbox"));
const allBoxes = () => Array.from(vakterEl.querySelectorAll("input.vakt-checkbox"));

// Why a vakt with nothing ticked yet can't be chosen, or null. A vakt that
// already has a choice is never blocked by these.
const vaktBlockReason = (shiftId, checkedShiftIds) => {
  if (checkedShiftIds.has(shiftId)) return null;
  if ([...checkedShiftIds].some((id) => shiftsConflict(shiftId, id))) {
    return "Kan ikke kombineres med en vakt du har valgt.";
  }
  if (wouldExceedRun(shiftId, checkedShiftIds)) {
    return rules.maxConsecutive === 2
      ? "Ville gitt tre vakter på rad."
      : `Ville gitt mer enn ${numberWord(rules.maxConsecutive)} vakter på rad.`;
  }
  return null;
};

// Re-run on every change. Nothing already ticked is ever disabled, and a full
// place stays disabled. Each vakt shows its choices while closed.
const updateAvailability = () => {
  const checkedShiftIds = new Set(allBoxes().filter((box) => box.checked).map((box) => box.dataset.shiftId));

  vaktCards().forEach((card) => {
    const boxes = boxesIn(card);
    const chosen = boxes.filter((box) => box.checked);
    const specific = chosen.filter((box) => box.dataset.flexible !== "true");
    const blocked = vaktBlockReason(card.dataset.shiftId, checkedShiftIds);
    const atLimit = Boolean(rules.maxOppgaver) && specific.length >= rules.maxOppgaver;

    boxes.forEach((box) => {
      // "Hva som helst" stays open at the limit: it replaces the others.
      const overLimit = atLimit && box.dataset.flexible !== "true";
      box.disabled = !box.checked && (box.dataset.full === "true" || Boolean(blocked) || overLimit);
      box.closest(".signup-chip").classList.toggle("signup-chip-disabled", box.disabled);
    });

    card.classList.toggle("signup-vakt-blocked", Boolean(blocked));
    card.classList.toggle("signup-vakt-chosen", chosen.length > 0);

    const reason = card.querySelector(".signup-vakt-reason");
    const limitNote = atLimit
      ? `Du har valgt ${numberWord(rules.maxOppgaver)} ${rules.maxOppgaver === 1 ? "oppgave" : "oppgaver"} på denne vakten.`
      : "";
    reason.textContent = blocked || limitNote;
    reason.hidden = !reason.textContent;
    reason.classList.toggle("signup-vakt-reason-note", !blocked);

    const summary = card.querySelector(".signup-vakt-summary");
    summary.replaceChildren(...chosen.map((box) => textEl("span", "signup-vakt-pick", box.dataset.name)));
    if (!chosen.length) {
      const full = boxes.every((box) => box.dataset.full === "true");
      if (full) summary.appendChild(textEl("span", "badge-full", "Fullt"));
      else if (blocked) summary.appendChild(textEl("span", "signup-vakt-unavailable", "Kan ikke velges"));
    }

    const experience = card.querySelector(".oppgave-experience");
    if (experience) experience.hidden = !chosen.length;
  });

  updateX1Eligibility(checkedShiftIds);
};

// Mirrors X1SignupViewSet.perform_create's eligibility check so the checkbox
// greys out live instead of only failing at submit. If the visitor unchecks
// vakter after having checked this box, it's force-unchecked rather than
// left in a stale, now-invalid state.
const updateX1Eligibility = (checkedShiftIds) => {
  const totalCount = checkedShiftIds.size;
  const coreCount = [...checkedShiftIds].filter((id) => {
    const shift = shiftsById[id];
    return shift && shift.vakt_number != null && shift.vakt_number >= rules.x1First && shift.vakt_number <= rules.x1Last;
  }).length;
  const eligible = totalCount >= rules.x1Min && coreCount >= rules.x1MinCore;

  if (!eligible) x1Checkbox.checked = false;
  x1Checkbox.disabled = !eligible;
  x1Option.classList.toggle("oppgave-option-disabled", !eligible);
  x1ReasonEl.hidden = eligible;
  const core = rules.x1MinCore
    ? ` og minst ${rules.x1MinCore} fra vakt ${rules.x1First}–${rules.x1Last}`
    : "";
  const have = rules.x1MinCore ? `, ${coreCount} av ${rules.x1MinCore}` : "";
  x1ReasonEl.textContent = eligible
    ? ""
    : `Krever minst ${rules.x1Min} vakter totalt${core} — du har ${totalCount} av ${rules.x1Min}${have}.`;
};

// Builds real DOM nodes rather than an HTML string -- shift.title/skill_name
// come from whoever has admin access on the event, and interpolating them
// into innerHTML would make a compromised/phished admin account a
// stored-XSS vector against every visitor to this public page.
// textContent/append with a string always inserts a text node, never markup.
const textEl = (tag, className, text) => {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
};

const experienceEl = (shift) => {
  const experience = document.createElement("div");
  experience.className = "oppgave-experience";
  experience.hidden = true;
  experience.appendChild(textEl("p", "oppgave-experience-question", "Har du relevant erfaring eller utdanning?"));

  [
    ["yes", " Ja"],
    ["no", " Nei"],
  ].forEach(([value, text]) => {
    const label = document.createElement("label");
    label.className = "oppgave-experience-option";
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = `exp-${shift.id}`;
    radio.value = value;
    label.append(radio, text);
    experience.appendChild(label);
  });

  const notes = document.createElement("textarea");
  notes.className = "oppgave-experience-notes";
  notes.placeholder = "Fortell kort om erfaringen din (valgfritt)";
  experience.appendChild(notes);
  return experience;
};

const oppgaveName = (slot) => (slot.is_flexible ? "Hva som helst" : slot.skill_name);

// One oppgave on one vakt. Its value is the oppgave *slot* id -- what gets
// signed up for.
const chipEl = (slot, shift) => {
  const label = document.createElement("label");
  label.className = "signup-chip";

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.className = "vakt-checkbox";
  checkbox.value = slot.id;
  checkbox.dataset.shiftId = shift.id;
  checkbox.dataset.flexible = Boolean(slot.is_flexible);
  checkbox.dataset.critical = shift.is_critical;
  checkbox.dataset.full = slot.is_full;
  checkbox.dataset.name = oppgaveName(slot);
  checkbox.disabled = slot.is_full;

  label.append(checkbox, textEl("span", "signup-chip-name", oppgaveName(slot)));
  if (slot.is_full) label.appendChild(textEl("span", "signup-chip-full", "Fullt"));
  return label;
};

// A vakt: a row that opens to show the oppgaver on it.
const vaktEl = (shift, slots) => {
  const card = document.createElement("div");
  card.className = "signup-vakt";
  card.dataset.shiftId = shift.id;
  const panelId = `vakt-panel-${shift.id}`;

  const header = document.createElement("button");
  header.type = "button";
  header.className = "signup-vakt-header";
  header.setAttribute("aria-expanded", "false");
  header.setAttribute("aria-controls", panelId);

  const main = textEl("span", "signup-vakt-main", "");
  const title = textEl("span", "signup-vakt-title", shift.title);
  if (shift.is_critical) title.appendChild(textEl("span", "badge-critical", "Krever erfaring"));
  main.append(title, textEl("span", "signup-vakt-time", `${formatDate(shift.date)} · ${formatTimeRange(shift)}`));
  header.append(main, textEl("span", "signup-vakt-summary", ""), textEl("span", "signup-vakt-chevron", ""));

  const panel = textEl("div", "signup-vakt-panel", "");
  panel.id = panelId;
  const inner = textEl("div", "signup-vakt-panel-inner", "");
  const reason = textEl("p", "signup-vakt-reason", "");
  reason.hidden = true;
  const chips = textEl("div", "signup-chips", "");
  chips.setAttribute("role", "group");
  chips.setAttribute("aria-label", `Oppgaver på ${shift.title}`);
  slots.forEach((slot) => chips.appendChild(chipEl(slot, shift)));
  inner.append(chips, reason);
  if (shift.is_critical) inner.appendChild(experienceEl(shift));
  panel.appendChild(inner);

  header.addEventListener("click", () => {
    const open = card.classList.toggle("is-open");
    header.setAttribute("aria-expanded", String(open));
  });

  card.append(header, panel);
  return card;
};

// On one vakt the choice is either specific oppgaver or "Hva som helst":
// ticking one kind clears the other on that vakt.
const onOppgaveChange = (box) => {
  if (box.checked) {
    boxesIn(box.closest(".signup-vakt"))
      .filter((other) => other.dataset.flexible !== box.dataset.flexible)
      .forEach((other) => (other.checked = false));
  }
  updateAvailability();
};

const closeAllVakter = () => {
  vaktCards().forEach((card) => {
    card.classList.remove("is-open");
    card.querySelector(".signup-vakt-header").setAttribute("aria-expanded", "false");
  });
};

const renderVakter = (shifts, oppgaveSlots, conflicts) => {
  vakterEl.replaceChildren();

  shiftsById = {};
  shifts.forEach((shift) => {
    shiftsById[shift.id] = shift;
  });
  // Every vakt of the event in order, as the backend counts "in a row" --
  // including any with no oppgave on it.
  const chronological = (a, b) => `${a.date}T${a.start_time}`.localeCompare(`${b.date}T${b.start_time}`);
  const ordered = [...shifts].sort(chronological);
  orderedShiftIds = ordered.map((shift) => String(shift.id));

  const slotsByShift = new Map();
  oppgaveSlots.forEach((slot) => {
    if (!slotsByShift.has(slot.shift)) slotsByShift.set(slot.shift, []);
    slotsByShift.get(slot.shift).push(slot);
  });
  renderRuleTexts(shifts, conflicts, oppgaveSlots.some((slot) => slot.is_flexible));

  // A vakt with no oppgave on it has nothing to sign up for.
  const offered = ordered.filter((shift) => slotsByShift.has(shift.id));
  if (!offered.length) {
    vakterEl.appendChild(textEl("p", "signup-empty", "Ingen vakter er lagt ut ennå — sjekk tilbake snart."));
    return;
  }

  let phase = null;
  let group = null;
  offered.forEach((shift) => {
    const label = phaseForShift(shift);
    if (label !== phase) {
      phase = label;
      group = textEl("div", "signup-vakt-group", "");
      group.appendChild(textEl("h4", "signup-vakt-group-title", label));
      vakterEl.appendChild(group);
    }
    // "Hva som helst" last, the rest alphabetically.
    const slots = slotsByShift
      .get(shift.id)
      .sort((a, b) => Number(a.is_flexible) - Number(b.is_flexible) || a.skill_name.localeCompare(b.skill_name, "no"));
    group.appendChild(vaktEl(shift, slots));
  });

  allBoxes().forEach((box) => box.addEventListener("change", () => onOppgaveChange(box)));
  updateAvailability();
};

const loadEvent = async () => {
  try {
    const eventResponse = await fetch(`${API_BASE_URL}/api/public/event/`);
    if (!eventResponse.ok) throw new Error(`event status ${eventResponse.status}`);
    const event = await eventResponse.json();

    loadingEl.hidden = true;

    if (event.signups_open === false) {
      closedEl.textContent = signupClosedMessage(event);
      closedEl.hidden = false;
      return;
    }

    currentEventId = event.id;
    conflictPairs = (event.conflicts || []).map((c) => [String(c.shift_a), String(c.shift_b)]);
    readRules(event);
    renderVakter(event.shifts || [], event.oppgave_slots || [], event.conflicts || []);
    formEl.hidden = false;
  } catch (err) {
    console.error("Error loading event", err);
    loadingEl.hidden = true;
    errorEl.hidden = false;
    errorEl.textContent = "Kunne ikke laste vakter og oppgaver akkurat nå. Prøv å laste siden på nytt.";
  }
};

loadEvent();

loginToggleBtn.addEventListener("click", () => {
  loginBox.hidden = !loginBox.hidden;
});

// ---- Google / Microsoft sign-in (see js/social-login.js) ----
const socialBox = document.getElementById("social-login");
const socialGoogleEl = document.getElementById("social-google");
const socialMicrosoftBtn = document.getElementById("social-microsoft");
let socialProviders = {};
let googleButtonRendered = false;

// The Google button is drawn (and Google's script loaded) only once the
// visitor opens the login box -- ordinary visitors never touch it.
const renderGoogleIfNeeded = () => {
  if (googleButtonRendered || loginBox.hidden || !socialProviders.google) return;
  googleButtonRendered = true;
  SocialLogin.renderGoogleButton(socialGoogleEl, socialProviders.google.client_id, (idToken) =>
    socialLogin(async () => idToken, "google")
  ).then((ok) => {
    if (!ok) googleButtonRendered = false;
  });
};

SocialLogin.loadProviders().then((providers) => {
  socialProviders = providers;
  if (!providers.google && !providers.microsoft) return;
  socialBox.hidden = false;
  socialGoogleEl.hidden = !providers.google;
  socialMicrosoftBtn.hidden = !providers.microsoft;
  renderGoogleIfNeeded();
});

loginToggleBtn.addEventListener("click", renderGoogleIfNeeded);

socialMicrosoftBtn.addEventListener("click", () =>
  socialLogin(() => SocialLogin.microsoftSignIn(socialProviders.microsoft.client_id), "microsoft")
);

// Shared by every way of logging in (password, Google, Microsoft): given a
// valid access token, load the volunteer's profile into the form and switch
// the page into "returning volunteer" mode. `created` is true when a social
// sign-in just made a brand-new account, whose profile is still blank.
const completeLogin = async (accessToken, created = false) => {
  authAccessToken = accessToken;

  const meResponse = await fetch(`${API_BASE_URL}/api/users/me/`, {
    headers: { Authorization: `Bearer ${authAccessToken}` },
  });
  if (!meResponse.ok) throw new Error("Kunne ikke hente brukeropplysningene dine.");
  const me = await meResponse.json();

  isLoggedIn = true;
  loggedInUserId = me.id;

  document.getElementById("signup-first-name").value = me.first_name || "";
  document.getElementById("signup-last-name").value = me.last_name || "";
  const emailField = document.getElementById("signup-email");
  emailField.value = me.email || "";
  // Email-change isn't part of this feature, and PATCHing it could desync
  // `username` (set equal to email only at registration) -- lock it once
  // we know who's logged in.
  emailField.disabled = true;
  document.getElementById("signup-phone").value = me.phone || "";
  document.getElementById("signup-address").value = me.address || "";
  document.getElementById("signup-birthdate").value = me.birthdate || "";
  document.getElementById("signup-qualifications").value = me.experience_notes || "";
  document.getElementById("signup-about").value = me.about || "";

  if (me.participation_years && me.participation_years.length) {
    participationYearsEl.textContent = `Du har tidligere vært med i: ${me.participation_years.join(", ")}.`;
    participationYearsEl.hidden = false;
  }

  loginStatusEl.textContent = created
    ? `Vi har opprettet en konto for ${me.email}. Fyll ut resten av opplysningene under.`
    : `Logget inn som ${me.email}. Opplysningene dine er fylt ut under.`;
  loginBox.hidden = true;
};

const resetLogin = () => {
  isLoggedIn = false;
  authAccessToken = null;
  loggedInUserId = null;
};

// Google / Microsoft: getToken() runs the provider's sign-in and resolves
// with an ID token, which the backend verifies and swaps for our JWT. A new
// e-mail gets a volunteer account created on the spot.
const socialLogin = async (getToken, provider) => {
  loginStatusEl.textContent = "";
  socialMicrosoftBtn.disabled = true;
  try {
    const idToken = await getToken();
    const response = await fetch(`${API_BASE_URL}/api/auth/social/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, id_token: idToken }),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(SocialLogin.errorMessage(body && body.code));
    await completeLogin(body.access, body.created);
  } catch (err) {
    if (err.code === "cancelled") return; // closed the popup -- nothing to say
    console.error("Error with social login", err);
    resetLogin();
    loginStatusEl.textContent =
      err.code === "popup_blocked"
        ? "Kunne ikke åpne innloggingen. Tillat popup-vinduer og prøv igjen."
        : err.message || "Kunne ikke logge inn.";
  } finally {
    socialMicrosoftBtn.disabled = false;
  }
};

loginSubmitBtn.addEventListener("click", async () => {
  loginStatusEl.textContent = "";
  const email = loginEmailInput.value.trim();
  const password = loginPasswordInput.value;
  if (!email || !password) {
    loginStatusEl.textContent = "Fyll ut e-post og passord.";
    return;
  }

  loginSubmitBtn.disabled = true;
  loginSubmitBtn.textContent = "Logger inn …";

  try {
    const tokenResponse = await fetch(`${API_BASE_URL}/api/token/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (!tokenResponse.ok) throw new Error("Feil e-post eller passord.");
    const tokenBody = await tokenResponse.json();
    await completeLogin(tokenBody.access);
  } catch (err) {
    console.error("Error logging in", err);
    resetLogin();
    loginStatusEl.textContent = err.message || "Kunne ikke logge inn.";
  } finally {
    loginSubmitBtn.disabled = false;
    loginSubmitBtn.textContent = "Logg inn";
  }
});

formEl.addEventListener("submit", async (event) => {
  event.preventDefault();
  statusEl.textContent = "";

  const selectedSlotBoxes = allBoxes().filter((box) => box.checked);
  if (!selectedSlotBoxes.length) {
    statusEl.textContent = "Velg minst én vakt, og hvilke oppgaver du vil ha der.";
    return;
  }

  const email = document.getElementById("signup-email").value.trim();
  const firstName = document.getElementById("signup-first-name").value.trim();
  const lastName = document.getElementById("signup-last-name").value.trim();
  const phone = document.getElementById("signup-phone").value.trim();
  const address = document.getElementById("signup-address").value.trim();
  const birthdate = document.getElementById("signup-birthdate").value;
  const qualifications = document.getElementById("signup-qualifications").value.trim();
  const about = document.getElementById("signup-about").value.trim();
  const wantsX1 = x1Checkbox.checked && !x1Checkbox.disabled;

  const signups = selectedSlotBoxes.map((checkbox) => {
    const slotId = checkbox.value;
    const isCritical = checkbox.dataset.critical === "true";
    if (!isCritical) return { slotId, body: {} };

    const card = checkbox.closest(".signup-vakt");
    const experienceAnswer = card.querySelector(`input[name="exp-${checkbox.dataset.shiftId}"]:checked`);
    const notes = card.querySelector(".oppgave-experience-notes");
    return {
      slotId,
      body: {
        has_relevant_experience: experienceAnswer ? experienceAnswer.value === "yes" : null,
        experience_notes: notes ? notes.value.trim() : "",
      },
    };
  });

  submitButton.disabled = true;
  submitButton.textContent = "Sender …";

  const fieldErrorKeys = ["email", "first_name", "last_name", "phone", "address", "birthdate", "experience_notes", "about"];

  try {
    let accessToken;

    if (isLoggedIn) {
      // Returning volunteer: update their real profile instead of creating
      // a duplicate-feeling anonymous account.
      const patchResponse = await fetch(`${API_BASE_URL}/api/users/${loggedInUserId}/`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authAccessToken}`,
        },
        body: JSON.stringify({
          first_name: firstName,
          last_name: lastName,
          phone,
          address,
          birthdate,
          experience_notes: qualifications,
          about,
        }),
      });
      const patchBody = await patchResponse.json().catch(() => ({}));

      if (!patchResponse.ok) {
        const fieldError = fieldErrorKeys.map((field) => patchBody?.[field]?.[0]).find(Boolean);
        throw new Error(fieldError || patchBody?.detail || "Kunne ikke oppdatere opplysningene dine.");
      }

      accessToken = authAccessToken;
    } else {
      const registerResponse = await fetch(`${API_BASE_URL}/api/register/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          first_name: firstName,
          last_name: lastName,
          phone,
          address,
          birthdate,
          experience_notes: qualifications,
          about,
        }),
      });
      const registerBody = await registerResponse.json().catch(() => ({}));

      if (!registerResponse.ok) {
        const fieldError = fieldErrorKeys.map((field) => registerBody?.[field]?.[0]).find(Boolean);
        throw new Error(fieldError || registerBody?.detail || "Kunne ikke opprette bruker.");
      }

      accessToken = registerBody.access;
    }

    // Sequential, not Promise.all: the backend rejects a vakt that would
    // overlap or complete a run of 3 consecutive vakter *already signed up
    // for* -- submitting in parallel means two vakter in the same batch
    // might each see the other as "not yet signed up" and both pass a
    // check that should have caught their combination. Awaiting each one
    // in turn means every request sees the prior ones in this same
    // submission as already persisted, so the checks apply correctly.
    const signupResults = [];
    for (const { slotId, body } of signups) {
      try {
        const res = await fetch(`${API_BASE_URL}/api/oppgave-slots/${slotId}/signup/`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify(body),
        });
        const resBody = await res.json().catch(() => ({}));
        signupResults.push({ ok: res.ok, detail: resBody?.detail });
      } catch (err) {
        signupResults.push({ ok: false, detail: null });
      }
    }

    // X1 is opt-in on top of the vakt signups above -- its own failure
    // (most likely the eligibility check re-run server-side) shouldn't be
    // conflated with a slot-signup failure, so it's tracked separately and
    // folded into the status message below.
    let x1Detail = null;
    let x1Failed = false;
    if (wantsX1) {
      try {
        const res = await fetch(`${API_BASE_URL}/api/x1-signups/`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ event: currentEventId }),
        });
        const resBody = await res.json().catch(() => ({}));
        x1Failed = !res.ok;
        // A ValidationError raised with a plain string (see
        // X1SignupViewSet.perform_create) serializes as a bare JSON array,
        // not `{detail: ...}` -- handle both shapes.
        x1Detail = Array.isArray(resBody) ? resBody[0] : resBody?.detail;
      } catch (err) {
        x1Failed = true;
      }
    }

    const failures = signupResults.filter((r) => !r.ok);
    const reasons = failures.map((f) => f.detail).filter(Boolean).join(" ");
    const x1Reason = x1Failed ? x1Detail || "Vaktleder (X1)-påmeldingen kunne ikke registreres." : "";

    if (failures.length === 0 && !x1Failed) {
      statusEl.textContent = isLoggedIn
        ? "Takk! Opplysningene og påmeldingen din er oppdatert."
        : "Takk for at du melder deg! Sjekk e-posten din for en lenke til å sette et passord, så kan du logge inn i appen og se oppgavene dine. Du får også beskjed nærmere jul.";
      formEl.reset();
      closeAllVakter();
      // reset() restores values but not the disabled attribute we set on
      // login, and clears the email value along with everything else --
      // put it back so a still-logged-in visitor doesn't see a blank,
      // disabled email field if they sign up for something else.
      if (isLoggedIn) document.getElementById("signup-email").value = email;
      // reset() doesn't fire change events, so re-run explicitly -- otherwise
      // vakter disabled by the just-submitted selection would stay disabled.
      updateAvailability();
    } else if (isLoggedIn) {
      const parts = [];
      if (failures.length) parts.push(`${failures.length} av ${signups.length} oppgaver kunne ikke registreres. ${reasons}`);
      if (x1Reason) parts.push(x1Reason);
      statusEl.textContent = `Opplysningene dine ble oppdatert, men ${parts.join(" ")}`;
    } else if (failures.length < signups.length) {
      const parts = [`${failures.length} av ${signups.length} oppgaver kunne ikke registreres. ${reasons}`];
      if (x1Reason) parts.push(x1Reason);
      statusEl.textContent = `Kontoen din ble opprettet, men ${parts.join(" ")} Logg inn i appen for å velge på nytt.`;
    } else {
      statusEl.textContent = `Kontoen din ble opprettet, men oppgavene kunne ikke registreres. ${reasons} ${x1Reason} Logg inn i appen for å velge oppgaver.`;
    }
  } catch (err) {
    console.error("Error signing up", err);
    statusEl.textContent = err.message || "Noe gikk galt. Prøv igjen.";
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = "Meld deg på";
  }
});

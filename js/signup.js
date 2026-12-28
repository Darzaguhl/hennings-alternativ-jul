// Volunteer signup, in three steps: which vakter, which oppgaver (only asked
// where there is more than one to choose between), and who you are. The vakter
// and oppgaver come from the public API; registering takes no password, and a
// returning volunteer can log in. All choices are sent together at the end.
//
// API base URL comes from js/config.js (window.API_BASE_URL), which Render
// generates per-environment at deploy time — see the Build Command in the
// Render static site settings. Falls back to config.js's committed default
// (preprod) for local dev.
const API_BASE_URL = window.API_BASE_URL;

const byId = (id) => document.getElementById(id);

const loadingEl = byId("signup-loading");
const errorEl = byId("signup-error");
const closedEl = byId("signup-closed");
const formEl = byId("signup-form");
const stepsEl = byId("signup-steps");
const titleEl = byId("signup-step-title");
const helpEl = byId("signup-step-help");
const firstThingsEl = byId("signup-first-things");
const vakterEl = byId("signup-vakter");
const tasksEl = byId("signup-tasks");
const perVaktEl = byId("signup-per-vakt");
const summaryListEl = byId("signup-summary-list");
const x1El = byId("signup-x1");
const x1Checkbox = byId("signup-x1-checkbox");
const experienceEl = byId("signup-experience");
const knownEl = byId("signup-known");
const detailsEl = byId("signup-details");
const participationYearsEl = byId("signup-participation-years");
const statusEl = byId("signup-status");
const backButton = byId("signup-back");
const countEl = byId("signup-count");
const nextButton = byId("signup-next");
const submitButton = byId("signup-submit");
const receiptEl = byId("signup-receipt");

const loginToggleWrap = byId("login-toggle-wrap");
const loginToggleBtn = byId("login-toggle-btn");
const loginBox = byId("login-box");
const loginEmailInput = byId("login-email");
const loginPasswordInput = byId("login-password");
const loginSubmitBtn = byId("login-submit");
const loginStatusEl = byId("login-status");
const loginLinkStatusEl = byId("login-link-status");
const existingEl = byId("signup-existing");
const existingLinkStatusEl = byId("existing-link-status");

// Set once a returning volunteer logs in, or a new one has registered --
// in-memory only, never persisted to localStorage/sessionStorage, since
// this is a one-shot form-fill page rather than a maintained session.
let isLoggedIn = false;
let authAccessToken = null;
let loggedInUserId = null;
let currentEventId = null;
let countWord = "påmeldt"; // what the numbers count, as the event says

// ---- What has been chosen ----
let chosen = new Set(); // vakt ids ticked in step 1
let already = new Set(); // vakt ids a logged-in volunteer has signed up for before
let prefs = { list: [], flex: true }; // oppgaver (skill ids) in priority order, for every vakt
let ownPrefs = new Map(); // vakt id -> {list, flex}, where one vakt is to be different
let step = 1;
let editing = null; // the vakt whose own oppgaver are being chosen
let editDetails = false; // a logged-in volunteer asked to see the personal fields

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
const parseDate = (isoDate) => new Date(`${isoDate}T00:00:00`);
const formatDate = (isoDate) => {
  const parsed = parseDate(isoDate);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString("no-NO", { day: "numeric", month: "long" });
};

// «Søndag 20. desember», with the holidays by name.
const HOLIDAYS = { "12-24": "Julaften", "12-25": "1. juledag", "12-26": "2. juledag" };
const dayHeading = (isoDate) => {
  const parsed = parseDate(isoDate);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  const name = HOLIDAYS[isoDate.slice(5)] || parsed.toLocaleDateString("no-NO", { weekday: "long" });
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${formatDate(isoDate)}`;
};

const shiftWhen = (shift) => `${formatDate(shift.date)} · ${formatTimeRange(shift)}`;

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

let shiftsById = new Map();
let slotsByShift = new Map();
let orderedShiftIds = []; // every vakt of the event, in order
// [idA, idB] pairs an admin has declared can't be combined -- not computed
// from start/end times: some overlapping vakter are fine to combine (see the
// backend's ShiftConflict model).
let conflictPairs = [];

const shiftsConflict = (idA, idB) =>
  conflictPairs.some(([a, b]) => (a === idA && b === idB) || (a === idB && b === idA));

const wouldExceedRun = (candidateId, takenIds) => {
  const limit = rules.maxConsecutive;
  const index = orderedShiftIds.indexOf(candidateId);
  if (!limit || index === -1) return false;
  const simulated = new Set(takenIds);
  simulated.add(candidateId);
  const run = limit + 1; // the shortest run that breaks the rule
  for (let start = index - limit; start <= index; start += 1) {
    if (start < 0 || start + run > orderedShiftIds.length) continue;
    if (orderedShiftIds.slice(start, start + run).every((id) => simulated.has(id))) return true;
  }
  return false;
};

// Why a vakt can't be added to the ones taken, or null.
const blockReason = (shiftId, takenIds) => {
  if ([...takenIds].some((id) => shiftsConflict(shiftId, id))) return "Kan ikke kombineres med en vakt du har valgt";
  if (wouldExceedRun(shiftId, takenIds)) {
    return rules.maxConsecutive === 2
      ? "Ville gitt tre vakter på rad"
      : `Ville gitt mer enn ${numberWord(rules.maxConsecutive)} vakter på rad`;
  }
  return null;
};

const slotsOf = (shiftId) => slotsByShift.get(shiftId) || [];
const specificOf = (shiftId) => slotsOf(shiftId).filter((slot) => !slot.is_flexible);
const flexibleOf = (shiftId) => slotsOf(shiftId).find((slot) => slot.is_flexible && !slot.is_full);
// Only a vakt with more than one real oppgave has anything to choose.
const needsChoice = (shiftId) => specificOf(shiftId).length > 1;
const isFull = (shiftId) => slotsOf(shiftId).every((slot) => slot.is_full);
const oppgaveName = (slot) => (slot.is_flexible ? "Hva som helst" : slot.skill_name);

// The oppgave slots that will be signed up for on one vakt, first choice first.
const picksFor = (shiftId) => {
  const open = specificOf(shiftId).filter((slot) => !slot.is_full);
  const flexible = flexibleOf(shiftId);
  if (!needsChoice(shiftId)) return open.length ? [open[0]] : flexible ? [flexible] : [];
  const wish = ownPrefs.get(shiftId) || prefs;
  const picks = wish.list.map((skill) => open.find((slot) => slot.skill === skill)).filter(Boolean);
  if (wish.flex && flexible) picks.push(flexible);
  return picks;
};

const pickTexts = (picks) => {
  let rank = 0;
  return picks.map((slot) => {
    if (slot.is_flexible) return oppgaveName(slot);
    rank += 1;
    return `${rank}. ${oppgaveName(slot)}`;
  });
};

const chosenInOrder = () => orderedShiftIds.filter((id) => chosen.has(id));
const choiceVakter = () => chosenInOrder().filter(needsChoice);
const lacking = () => chosenInOrder().filter((id) => !picksFor(id).length);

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

// A whole row to tap, with its checkbox. The key finds it again after a redraw.
const optionEl = ({ key, checked, disabled, onChange, lines, mark }) => {
  const label = textEl("label", "signup-option", "");
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = checked;
  box.disabled = Boolean(disabled);
  box.dataset.key = key;
  box.addEventListener("change", () => onChange(box.checked));
  const body = textEl("span", "signup-option-body", "");
  body.append(...lines.filter(Boolean));
  label.append(box, body);
  if (mark) label.appendChild(textEl("span", "signup-option-rank", mark));
  return label;
};

// Redrawing replaces the row that was just tapped; put the keyboard back on it.
const keepingFocus = (draw) => {
  const key = document.activeElement && document.activeElement.dataset.key;
  draw();
  if (key) {
    const again = formEl.querySelector(`[data-key="${key}"]`);
    if (again) again.focus({ preventScroll: true });
  }
};

// «12 av 20 påmeldt · mangler 8», or «godkjent» where only those are counted. Nothing when the event doesn't show
// the numbers.
const signedEl = (shift) => {
  if (shift.signed_up === null || shift.signed_up === undefined) return null;
  const missing = shift.needed ? Math.max(shift.needed - shift.signed_up, 0) : 0;
  const text = shift.needed ? `${shift.signed_up} av ${shift.needed} ${countWord}` : `${shift.signed_up} ${countWord}`;
  return textEl(
    "span",
    missing ? "signup-signed signup-signed-missing" : "signup-signed",
    missing ? `${text} · mangler ${missing}` : text
  );
};

// ---- Step 1: the vakter ----
const toggleVakt = (shiftId, on) => {
  if (on) chosen.add(shiftId);
  else {
    chosen.delete(shiftId);
    ownPrefs.delete(shiftId);
  }
  render();
};

const renderVakter = () => {
  // A vakt with no oppgave on it has nothing to sign up for.
  const offered = orderedShiftIds.filter((id) => slotsByShift.has(id)).map((id) => shiftsById.get(id));
  if (!offered.length) {
    vakterEl.replaceChildren(textEl("p", "signup-empty", "Ingen vakter er lagt ut ennå — sjekk tilbake snart."));
    return;
  }

  const days = new Map();
  offered.forEach((shift) => {
    if (!days.has(shift.date)) days.set(shift.date, []);
    days.get(shift.date).push(shift);
  });
  const taken = new Set([...already, ...chosen]);

  vakterEl.replaceChildren(
    ...[...days].map(([date, shifts]) => {
      const day = textEl("div", "signup-day", "");
      day.appendChild(textEl("h4", "", dayHeading(date)));
      shifts.forEach((shift) => {
        const mine = already.has(shift.id);
        const on = chosen.has(shift.id);
        const full = !mine && !on && isFull(shift.id);
        const blocked = mine || on || full ? null : blockReason(shift.id, taken);
        const note = mine ? "Du er allerede påmeldt" : full ? "Fullt" : blocked;
        day.appendChild(
          optionEl({
            key: `vakt-${shift.id}`,
            checked: mine || on,
            disabled: mine || full || Boolean(blocked),
            onChange: (value) => toggleVakt(shift.id, value),
            lines: [
              textEl("span", "signup-option-title", shift.title),
              textEl("span", "signup-option-meta", formatTimeRange(shift) + (shift.is_critical ? " · Krever erfaring" : "")),
              signedEl(shift),
              note ? textEl("span", "signup-option-note", note) : null,
            ],
          })
        );
      });
      return day;
    })
  );
};

// ---- Step 2: the oppgaver ----
const wishNow = () => (editing === null ? prefs : ownPrefs.get(editing) || { list: [...prefs.list], flex: prefs.flex });

const setWish = (wish) => {
  if (editing === null) prefs = wish;
  else ownPrefs.set(editing, wish);
  render();
};

// The number on an oppgave, when the event shows it and the list is for one vakt: across several vakter one number
// would say nothing.
const countOn = (vakter, skillId) => {
  if (vakter.length !== 1) return null;
  const count = specificOf(vakter[0]).find((slot) => slot.skill === skillId)?.signup_count;
  return count === null || count === undefined ? null : textEl("span", "signup-signed", `${count} ${countWord}`);
};

const renderTasks = () => {
  const vakter = editing === null ? choiceVakter() : [editing];
  // One row per oppgave, however many vakter it is offered on; full only if full on all of them.
  const tasks = new Map();
  vakter.forEach((id) =>
    specificOf(id).forEach((slot) => {
      const task = tasks.get(slot.skill) || { id: slot.skill, name: slot.skill_name, summary: slot.skill_summary, full: true };
      task.full = task.full && slot.is_full;
      tasks.set(slot.skill, task);
    })
  );
  const wish = wishNow();
  const list = wish.list.filter((id) => tasks.has(id));

  const rows = [];
  if (vakter.some((id) => flexibleOf(id))) {
    rows.push(
      optionEl({
        key: "flex",
        checked: wish.flex,
        onChange: (value) => setWish({ list, flex: value }),
        lines: [
          textEl("span", "signup-option-title", "Hva som helst"),
          textEl("span", "signup-option-meta", "Du hjelper der det trengs mest."),
        ],
      })
    );
  }
  [...tasks.values()]
    .sort((a, b) => a.name.localeCompare(b.name, "no"))
    .forEach((task) => {
      const rank = list.indexOf(task.id);
      const on = rank > -1;
      const atLimit = Boolean(rules.maxOppgaver) && list.length >= rules.maxOppgaver;
      rows.push(
        optionEl({
          key: `task-${task.id}`,
          checked: on,
          disabled: !on && (task.full || atLimit),
          onChange: (value) =>
            setWish({ list: value ? [...list, task.id] : list.filter((id) => id !== task.id), flex: wish.flex }),
          mark: on ? String(rank + 1) : "",
          lines: [
            textEl("span", "signup-option-title", task.name + (task.full ? " (fullt)" : "")),
            task.summary ? textEl("span", "signup-option-meta", task.summary) : null,
            countOn(vakter, task.id),
          ],
        })
      );
    });
  tasksEl.replaceChildren(...rows);

  if (editing !== null || vakter.length < 2) {
    // With one vakt the list above is all there is, apart from saying if it gives nothing.
    perVaktEl.replaceChildren();
    return;
  }
  perVaktEl.replaceChildren(
    textEl("h4", "", "Noe annet på en av vaktene?"),
    ...vakter.map((id) => {
      const shift = shiftsById.get(id);
      const picks = picksFor(id);
      const row = textEl("div", "signup-vakt-row", "");
      const body = textEl("div", "", "");
      body.append(
        textEl("strong", "", shift.title),
        picks.length
          ? textEl("span", "signup-option-meta", pickTexts(picks).join(", "))
          : textEl("span", "signup-option-note", "Ingen av valgene dine finnes her. Trykk «Endre».")
      );
      const edit = textEl("button", "btn signup-back", "Endre");
      edit.type = "button";
      edit.setAttribute("aria-label", `Endre oppgaver på ${shift.title}`);
      edit.addEventListener("click", () => go(2, id));
      row.append(body, edit);
      return row;
    })
  );
};

// ---- Step 3: the overview and who you are ----
const x1Eligible = () => {
  const taken = [...new Set([...already, ...chosen])];
  const core = taken.filter((id) => {
    const number = shiftsById.get(id) && shiftsById.get(id).vakt_number;
    return number != null && number >= rules.x1First && number <= rules.x1Last;
  }).length;
  return taken.length >= rules.x1Min && core >= rules.x1MinCore;
};

const REQUIRED_FIELDS = ["signup-first-name", "signup-last-name", "signup-email", "signup-phone", "signup-birthdate", "signup-address"];

const renderOverview = () => {
  summaryListEl.replaceChildren(
    ...chosenInOrder().map((id) => {
      const shift = shiftsById.get(id);
      const item = textEl("li", "signup-summary-item", "");
      const body = textEl("div", "signup-summary-body", "");
      body.append(
        textEl("strong", "", shift.title),
        textEl("span", "signup-summary-when", shiftWhen(shift)),
        textEl("span", "", pickTexts(picksFor(id)).join(", "))
      );
      item.appendChild(body);
      return item;
    })
  );

  x1El.hidden = !x1Eligible();
  if (x1El.hidden) x1Checkbox.checked = false;

  const critical = chosenInOrder().map((id) => shiftsById.get(id)).filter((shift) => shift.is_critical);
  experienceEl.hidden = !critical.length;
  byId("signup-experience-why").textContent = `Spørsmålet gjelder ${critical.map((shift) => shift.title).join(" og ")}.`;

  // Someone logged in with everything on file has nothing to fill in.
  const complete = isLoggedIn && REQUIRED_FIELDS.every((field) => byId(field).value.trim());
  knownEl.hidden = !complete || editDetails;
  detailsEl.hidden = !knownEl.hidden;
  if (!knownEl.hidden) {
    byId("signup-known-text").textContent =
      `Vi har opplysningene dine: ${byId("signup-first-name").value} ${byId("signup-last-name").value}, ${byId("signup-email").value}.`;
  }
};

// ---- The steps ----
const countText = () => {
  if (!chosen.size) return "Velg minst én vakt";
  return chosen.size === 1 ? "1 vakt valgt" : `${chosen.size} vakter valgt`;
};

const render = () => {
  keepingFocus(() => {
    const anyChoice = choiceVakter().length > 0;
    const names = ["1. Vakter", chosen.size && !anyChoice ? "2. Ingen valg" : "2. Oppgaver", "3. Send"];
    stepsEl.replaceChildren(
      ...names.map((name, index) => {
        const item = textEl("li", "", name);
        if (index + 1 === step) item.setAttribute("aria-current", "step");
        return item;
      })
    );

    byId("signup-step-1").hidden = step !== 1;
    byId("signup-step-2").hidden = step !== 2;
    byId("signup-step-3").hidden = step !== 3;
    firstThingsEl.hidden = step !== 1;
    loginToggleWrap.hidden = step !== 1 && existingEl.hidden && loginBox.hidden;
    helpEl.hidden = step === 3;

    let blocked = false;
    if (step === 1) {
      titleEl.textContent = "Når kan du?";
      helpEl.textContent = "Trykk på vaktene du kan ta.";
      renderVakter();
      blocked = !chosen.size;
      countEl.textContent = countText();
    } else if (step === 2) {
      const many = choiceVakter().length;
      const limit = rules.maxOppgaver ? `inntil ${numberWord(rules.maxOppgaver)}` : "de du kan tenke deg";
      titleEl.textContent = editing === null ? "Hva vil du gjøre?" : shiftsById.get(editing).title;
      helpEl.textContent =
        editing !== null
          ? `Gjelder bare denne vakten. Velg ${limit}, i den rekkefølgen du helst vil.`
          : many > 1
            ? `Velg én gang for alle ${many} vaktene: ${limit}, i den rekkefølgen du helst vil.`
            : `${shiftsById.get(choiceVakter()[0]).title}: velg ${limit}, i den rekkefølgen du helst vil.`;
      renderTasks();
      const missing = editing === null ? lacking() : picksFor(editing).length ? [] : [editing];
      blocked = missing.length > 0;
      countEl.textContent = !blocked
        ? editing === null
          ? countText()
          : ""
        : missing.length === 1
          ? `Velg en oppgave for ${shiftsById.get(missing[0]).title}`
          : `${missing.length} vakter mangler oppgave`;
    } else {
      titleEl.textContent = "Se over og send";
      renderOverview();
      countEl.textContent = "";
    }

    backButton.hidden = step === 1 || editing !== null;
    nextButton.hidden = step === 3;
    submitButton.hidden = step !== 3;
    nextButton.disabled = blocked;
    nextButton.textContent = editing !== null ? "Ferdig" : "Neste";
  });
};

// Each step is a page in the browser's history, so the phone's back button goes one step back.
const show = (nextStep, nextEditing) => {
  step = nextStep;
  editing = nextEditing;
  // A step that no longer has anything to show (the choices were sent, or changed) falls back to the first.
  if (!chosen.size) step = 1;
  if (step === 2 && !choiceVakter().length) step = 1;
  if (step !== 2 || (editing !== null && !chosen.has(editing))) editing = null;
  statusEl.textContent = "";
  render();
  // To the top of the step, clear of the header, unless it is already in view.
  const top = stepsEl.getBoundingClientRect().top;
  if (top < 90 || top > window.innerHeight * 0.6) stepsEl.scrollIntoView({ block: "start" });
  titleEl.focus({ preventScroll: true });
};

const go = (nextStep, nextEditing = null) => {
  history.pushState({ step: nextStep, editing: nextEditing }, "");
  show(nextStep, nextEditing);
};

window.addEventListener("popstate", (event) => {
  if (formEl.hidden && receiptEl.hidden) return;
  const state = event.state || { step: 1, editing: null };
  if (!receiptEl.hidden) showForm();
  else show(state.step || 1, state.editing ?? null);
});

nextButton.addEventListener("click", () => {
  if (editing !== null) history.back();
  else if (step === 1) go(choiceVakter().length ? 2 : 3);
  else go(3);
});
backButton.addEventListener("click", () => history.back());
byId("signup-known-edit").addEventListener("click", () => {
  editDetails = true;
  render();
});

// ---- Loading ----
// The explanatory text on the page says what the rules currently are.
const setRuleText = (id, text) => {
  const el = byId(id);
  if (el) el.textContent = text;
};

const renderRuleTexts = (shifts, conflicts, hasFlexible) => {
  const { maxOppgaver, maxConsecutive, x1Min, x1MinCore, x1First, x1Last } = rules;

  const limitText = maxOppgaver
    ? `Du kan velge inntil ${numberWord(maxOppgaver)} ${maxOppgaver === 1 ? "oppgave" : "oppgaver"} på hver vakt, i prioritert rekkefølge: den du krysser av først er førstevalget.`
    : "Velg de oppgavene du kan tenke deg. Den du krysser av først er førstevalget.";
  const flexibleText = hasFlexible ? " I tillegg kan du krysse av for «Hva som helst» som reserve." : "";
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

const renderAboutTasks = (slots) => {
  const described = new Map(
    slots.filter((slot) => slot.skill_summary).map((slot) => [oppgaveName(slot), slot.skill_summary])
  );
  byId("signup-about-tasks").hidden = !described.size;
  byId("signup-about-list").replaceChildren(
    ...[...described]
      .sort(([a], [b]) => a.localeCompare(b, "no"))
      .flatMap(([name, summary]) => [textEl("dt", "", name), textEl("dd", "", summary)])
  );
};

const takeEvent = (event) => {
  currentEventId = event.id;
  countWord = event.vakt_counts_mode === "approved" ? "godkjent" : "påmeldt";
  conflictPairs = (event.conflicts || []).map((c) => [c.shift_a, c.shift_b]);
  readRules(event);

  const shifts = event.shifts || [];
  const slots = event.oppgave_slots || [];
  shiftsById = new Map(shifts.map((shift) => [shift.id, shift]));
  // Every vakt of the event in order, as the backend counts "in a row" --
  // including any with no oppgave on it.
  const startOf = (shift) => `${shift.date}T${shift.start_time}`;
  orderedShiftIds = [...shifts].sort((a, b) => startOf(a).localeCompare(startOf(b))).map((shift) => shift.id);
  slotsByShift = new Map();
  slots.forEach((slot) => {
    if (!slotsByShift.has(slot.shift)) slotsByShift.set(slot.shift, []);
    slotsByShift.get(slot.shift).push(slot);
  });

  renderRuleTexts(shifts, event.conflicts || [], slots.some((slot) => slot.is_flexible));
  renderAboutTasks(slots);
};

const fetchEvent = async () => {
  const response = await fetch(`${API_BASE_URL}/api/public/event/`);
  if (!response.ok) throw new Error(`event status ${response.status}`);
  return response.json();
};

const loadEvent = async () => {
  try {
    const event = await fetchEvent();
    loadingEl.hidden = true;

    if (event.signups_open === false) {
      closedEl.textContent = signupClosedMessage(event);
      closedEl.hidden = false;
      return;
    }

    takeEvent(event);
    history.replaceState({ step: 1, editing: null }, "");
    formEl.hidden = false;
    stepsEl.hidden = false;
    titleEl.hidden = false;
    render();
    resumeLogin();
  } catch (err) {
    console.error("Error loading event", err);
    loadingEl.hidden = true;
    errorEl.hidden = false;
    errorEl.textContent = "Kunne ikke laste vakter og oppgaver akkurat nå. Prøv å laste siden på nytt.";
  }
};

// Already logged in on «Min side» in this tab: no need to ask again.
const resumeLogin = async () => {
  if (!window.Session.loggedIn()) return;
  try {
    const access = await window.Session.renew();
    if (access) await completeLogin(access);
  } catch (err) {
    console.error("Error resuming login", err);
  }
};

loadEvent();

// ---- Logging in ----
byId("signup-logout").addEventListener("click", () => {
  window.Session.clear();
  window.location.reload();
});

loginToggleBtn.addEventListener("click", () => {
  loginBox.hidden = !loginBox.hidden;
  loginStatusEl.textContent = "";
});

// The vakter the logged-in volunteer has signed up for before. They count towards the rules, and can't be picked
// twice; a choice that no longer fits with them is taken out, and said. Returns the titles taken out.
const loadAlready = async () => {
  const response = await fetch(`${API_BASE_URL}/api/events/${currentEventId}/my-schedule/`, {
    headers: { Authorization: `Bearer ${authAccessToken}` },
  });
  if (!response.ok) throw new Error("Kunne ikke hente vaktene dine.");
  const schedule = await response.json();
  already = new Set((schedule.signups || []).map((signup) => signup.shift));

  const dropped = [];
  const kept = new Set(already);
  chosenInOrder().forEach((id) => {
    if (already.has(id) || blockReason(id, kept)) {
      dropped.push(shiftsById.get(id).title);
      chosen.delete(id);
      ownPrefs.delete(id);
    } else {
      kept.add(id);
    }
  });
  return dropped;
};

// Given a valid access token, load the volunteer's profile into the form and
// switch the page into "returning volunteer" mode. `created` is true when a
// social sign-in just made a brand-new account, whose profile is still blank
// (only the password login exists for now; the Azure sign-in will use this too).
const completeLogin = async (accessToken, created = false) => {
  authAccessToken = accessToken;

  const meResponse = await fetch(`${API_BASE_URL}/api/users/me/`, {
    headers: { Authorization: `Bearer ${authAccessToken}` },
  });
  if (!meResponse.ok) throw new Error("Kunne ikke hente brukeropplysningene dine.");
  const me = await meResponse.json();

  isLoggedIn = true;
  loggedInUserId = me.id;
  byId("signup-whoami").hidden = false;

  byId("signup-first-name").value = me.first_name || "";
  byId("signup-last-name").value = me.last_name || "";
  const emailField = byId("signup-email");
  emailField.value = me.email || "";
  // Email-change isn't part of this feature, and PATCHing it could desync
  // `username` (set equal to email only at registration) -- lock it once
  // we know who's logged in.
  emailField.disabled = true;
  byId("signup-phone").value = me.phone || "";
  byId("signup-address").value = me.address || "";
  byId("signup-birthdate").value = me.birthdate || "";
  byId("signup-qualifications").value = me.experience_notes || "";
  byId("signup-about").value = me.about || "";

  if (me.participation_years && me.participation_years.length) {
    participationYearsEl.textContent = `Du har tidligere vært med i: ${me.participation_years.join(", ")}.`;
    participationYearsEl.hidden = false;
  }

  // Without the list the server still refuses what doesn't fit, so this never stops a login.
  const dropped = await loadAlready().catch((err) => {
    console.error("Error loading own vakter", err);
    return [];
  });
  const hello = created
    ? `Vi har opprettet en konto for ${me.email}. Fyll ut resten av opplysningene i siste steg.`
    : `Logget inn som ${me.email}.`;
  const had = already.size ? " Vakter du allerede har, er merket." : "";
  const took = dropped.length ? ` Vi har tatt bort ${dropped.join(" og ")}, som ikke passer med dem.` : "";
  loginStatusEl.textContent = `${hello}${had}${took}`;
  // Nothing left to ask once they are in: the message above takes the button's place.
  loginBox.hidden = true;
  loginToggleBtn.hidden = true;

  const resumed = !existingEl.hidden;
  existingEl.hidden = true;
  show(step, null);
  loginToggleWrap.hidden = step !== 1;
  // Logged in from the last step: say it there, by the button they are about to press.
  if (resumed && step === 3) {
    statusEl.textContent = `${loginStatusEl.textContent} Se over, og trykk «Meld deg på».`;
    statusEl.scrollIntoView({ block: "center" });
  }
};

// A link to set (or replace) the password, sent to the e-mail. The server answers the same whether or not the
// address has an account.
const sendPasswordLink = async (email, outEl, button) => {
  if (!email) {
    outEl.textContent = "Fyll ut e-postadressen din først.";
    return;
  }
  button.disabled = true;
  outEl.textContent = "Sender …";
  try {
    const res = await fetch(`${API_BASE_URL}/api/password-setup/request/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    if (res.status === 429) {
      outEl.textContent = "Du har bedt om flere lenker på kort tid. Vent litt, og prøv igjen.";
    } else if (!res.ok) {
      throw new Error(`status ${res.status}`);
    } else {
      outEl.textContent = `Vi har sendt en lenke til ${email}. Sett et passord der, kom tilbake hit og logg inn. La denne siden være åpen, så blir valgene dine stående.`;
    }
  } catch (err) {
    console.error("Error requesting password link", err);
    outEl.textContent = "Kunne ikke sende lenken. Prøv igjen.";
  } finally {
    button.disabled = false;
  }
};

const signupEmail = () => byId("signup-email").value.trim();

byId("login-send-link").addEventListener("click", (event) => {
  sendPasswordLink(loginEmailInput.value.trim() || signupEmail(), loginLinkStatusEl, event.currentTarget);
});
byId("existing-send-link").addEventListener("click", (event) => {
  sendPasswordLink(signupEmail(), existingLinkStatusEl, event.currentTarget);
});
byId("existing-login").addEventListener("click", () => {
  loginToggleWrap.hidden = false;
  loginBox.hidden = false;
  loginEmailInput.value = signupEmail();
  loginToggleWrap.scrollIntoView({ behavior: "smooth", block: "center" });
  loginPasswordInput.focus({ preventScroll: true });
});

const resetLogin = () => {
  window.Session.clear();
  byId("signup-whoami").hidden = true;
  isLoggedIn = false;
  authAccessToken = null;
  loggedInUserId = null;
  already = new Set();
  loginToggleBtn.hidden = false;
};

const logIn = async () => {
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
    await completeLogin(await window.Session.login(email, password));
  } catch (err) {
    console.error("Error logging in", err);
    resetLogin();
    loginStatusEl.textContent = err.message || "Kunne ikke logge inn.";
  } finally {
    loginSubmitBtn.disabled = false;
    loginSubmitBtn.textContent = "Logg inn";
  }
};

loginSubmitBtn.addEventListener("click", logIn);
[loginEmailInput, loginPasswordInput].forEach((input) =>
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") logIn();
  })
);

// ---- The receipt ----
// It takes the form's place, and lists what went in and what did not.
function showForm() {
  receiptEl.hidden = true;
  formEl.hidden = false;
  stepsEl.hidden = false;
  titleEl.hidden = false;
  show(1, null);
}

const receiptList = (heading, entries) => {
  if (!entries.length) return [];
  const list = textEl("ul", "signup-summary-list", "");
  entries.forEach(({ title, lines }) => {
    const item = textEl("li", "signup-summary-item", "");
    const body = textEl("div", "signup-summary-body", "");
    body.append(textEl("strong", "", title), ...lines.map((line) => textEl("span", "", line)));
    item.appendChild(body);
    list.appendChild(item);
  });
  return [textEl("h4", "signup-subheading", heading), list];
};

// Something to watch while waiting for the answer. Nothing is downloaded before it is started.
const filmForNewcomers = () => {
  const film = textEl("video", "signup-receipt-film", "");
  film.controls = true;
  film.playsInline = true;
  film.preload = "none";
  film.poster = "images/video-poster.jpg";
  film.src = "video/frivillig.mp4";
  return [textEl("h4", "signup-subheading", "Se hva du kan forvente som frivillig"), film];
};

const showReceipt = ({ vakter, x1, returning }) => {
  const sent = [];
  const failed = [];
  vakter.forEach(({ title, when, picks }) => {
    const ok = picks.filter((pick) => pick.ok).map((pick) => pick.text);
    const not = picks.filter((pick) => !pick.ok);
    if (ok.length) sent.push({ title, lines: [when, ok.join(", ")] });
    if (not.length) failed.push({ title, lines: [when, ...not.map((pick) => `${pick.text}: ${pick.reason}`)] });
  });
  if (x1) {
    const entry = { title: "Vaktleder (X1)", lines: [x1.ok ? "Ønsket er registrert." : x1.reason] };
    (x1.ok ? sent : failed).push(entry);
  }

  const heading = !failed.length
    ? "Takk! Påmeldingen er sendt"
    : sent.length
      ? "Noe ble ikke registrert"
      : "Ingen av valgene ble registrert";

  let next = "";
  if (sent.length) {
    next = returning
      ? "Vi går gjennom det nye, og du får beskjed når det er godkjent."
      : "Vi går gjennom påmeldingen og gir deg beskjed på e-post når den er godkjent.";
  }
  if (!returning) {
    next += " Sjekk e-posten din for en lenke til å sette et passord, så kan du logge inn her eller i appen.";
  }

  const again = textEl("button", "btn btn-secondary", failed.length ? "Velg på nytt" : "Meld på flere vakter");
  again.type = "button";
  again.addEventListener("click", showForm);

  receiptEl.replaceChildren(
    textEl("h4", "signup-receipt-title", heading),
    ...receiptList("Ikke registrert", failed),
    ...receiptList("Sendt inn", sent),
    textEl("p", "signup-receipt-next", next.trim()),
    ...(sent.length ? filmForNewcomers() : []),
    again
  );

  formEl.hidden = true;
  stepsEl.hidden = true;
  titleEl.hidden = true;
  helpEl.hidden = true;
  firstThingsEl.hidden = true;
  loginToggleWrap.hidden = true;
  receiptEl.hidden = false;
  receiptEl.scrollIntoView({ behavior: "smooth", block: "start" });
  receiptEl.focus({ preventScroll: true });
};

// Forget what was just sent. The personal details stay for the next round.
const clearChoices = () => {
  chosen = new Set();
  prefs = { list: [], flex: true };
  ownPrefs = new Map();
  x1Checkbox.checked = false;
  experienceEl.querySelectorAll("input").forEach((radio) => (radio.checked = false));
  byId("signup-experience-notes").value = "";
  editDetails = false;
  history.replaceState({ step: 1, editing: null }, "");
};

// Fresh numbers, and what is now one's own, for the next round. The receipt stands whether or not this works.
const refresh = async () => {
  try {
    takeEvent(await fetchEvent());
    await loadAlready();
    if (!formEl.hidden) render();
  } catch (err) {
    console.error("Error refreshing", err);
  }
};

// ---- Sending ----
formEl.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (step !== 3 || submitButton.disabled) return;
  statusEl.textContent = "";
  existingEl.hidden = true;
  existingLinkStatusEl.textContent = "";

  if (!chosen.size || lacking().length) {
    statusEl.textContent = "Velg minst én vakt, og hvilke oppgaver du vil ha der.";
    return;
  }

  const email = byId("signup-email").value.trim();
  const firstName = byId("signup-first-name").value.trim();
  const lastName = byId("signup-last-name").value.trim();
  const phone = byId("signup-phone").value.trim();
  const address = byId("signup-address").value.trim();
  const birthdate = byId("signup-birthdate").value;
  const qualifications = byId("signup-qualifications").value.trim();
  const about = byId("signup-about").value.trim();
  const wantsX1 = !x1El.hidden && x1Checkbox.checked;
  const experience = experienceEl.querySelector("input:checked");
  const experienceNotes = byId("signup-experience-notes").value.trim();

  // Sent vakt by vakt, first choice first: the order they arrive in is the priority. Taken now, so that each
  // answer lands on its own line in the receipt.
  const signups = [];
  const receiptVakter = chosenInOrder().map((id) => {
    const shift = shiftsById.get(id);
    const picks = picksFor(id);
    const texts = pickTexts(picks).map((text) => ({ text }));
    picks.forEach((slot, index) => {
      const body = shift.is_critical
        ? { has_relevant_experience: experience ? experience.value === "yes" : null, experience_notes: experienceNotes }
        : {};
      signups.push({ slotId: slot.id, body, line: texts[index] });
    });
    return { title: shift.title, when: shiftWhen(shift), picks: texts };
  });

  submitButton.disabled = true;
  submitButton.textContent = "Sender …";
  backButton.disabled = true;

  // Said as it was before this press: registering logs the visitor in for the rest of the visit.
  const returning = isLoggedIn;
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

      if (patchResponse.status === 401) {
        // A login lasts an hour. Bring it back, or there is no way to log in again
        // without reloading and losing the vakter already ticked.
        resetLogin();
        loginStatusEl.textContent = "";
        loginToggleWrap.hidden = false;
        loginBox.hidden = false;
        throw new Error("Innloggingen har gått ut. Logg inn på nytt over, og send inn en gang til.");
      }

      if (!patchResponse.ok) {
        editDetails = true;
        render();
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
        // The second test is for a server that doesn't send the code yet.
        const taken =
          registerBody?.code === "email_exists" || /already exists/.test(registerBody?.email?.[0] || "");
        if (taken) {
          existingEl.hidden = false;
          existingEl.scrollIntoView({ behavior: "smooth", block: "center" });
          return;
        }
        const fieldError = fieldErrorKeys.map((field) => registerBody?.[field]?.[0]).find(Boolean);
        throw new Error(fieldError || registerBody?.detail || "Kunne ikke opprette bruker.");
      }

      accessToken = registerBody.access;

      // Stay logged in for this visit, so more vakter can be sent, and Min side opened, without a password.
      window.Session.save(registerBody);
      byId("signup-whoami").hidden = false;
      isLoggedIn = true;
      authAccessToken = accessToken;
      loggedInUserId = registerBody.user.id;
      byId("signup-email").disabled = true;
      loginToggleBtn.hidden = true;
      loginBox.hidden = true;
    }

    // Sequential, not Promise.all: the backend rejects a vakt that would
    // overlap or complete a run of 3 consecutive vakter *already signed up
    // for* -- submitting in parallel means two vakter in the same batch
    // might each see the other as "not yet signed up" and both pass a
    // check that should have caught their combination. Awaiting each one
    // in turn means every request sees the prior ones in this same
    // submission as already persisted, so the checks apply correctly.
    for (const { slotId, body, line } of signups) {
      try {
        const res = await fetch(`${API_BASE_URL}/api/oppgave-slots/${slotId}/signup/`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          // «via» lets the planners see that this came from the website.
          body: JSON.stringify({ ...body, via: "web" }),
        });
        const resBody = await res.json().catch(() => ({}));
        line.ok = res.ok;
        line.reason = resBody?.detail || "Kunne ikke registreres.";
      } catch (err) {
        line.ok = false;
        line.reason = "Kunne ikke registreres.";
      }
    }

    // X1 is opt-in on top of the vakt signups above -- its own failure
    // (most likely the eligibility check re-run server-side) is tracked
    // separately rather than as a failed vakt.
    let x1 = null;
    if (wantsX1) {
      x1 = { ok: false, reason: "Vaktleder (X1)-påmeldingen kunne ikke registreres." };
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
        x1.ok = res.ok;
        // A ValidationError raised with a plain string (see
        // X1SignupViewSet.perform_create) serializes as a bare JSON array,
        // not `{detail: ...}` -- handle both shapes.
        x1.reason = (Array.isArray(resBody) ? resBody[0] : resBody?.detail) || x1.reason;
      } catch (err) {
        console.error("Error signing up for X1", err);
      }
    }

    clearChoices();
    showReceipt({ vakter: receiptVakter, x1, returning });
    refresh();
  } catch (err) {
    console.error("Error signing up", err);
    statusEl.textContent = err.message || "Noe gikk galt. Prøv igjen.";
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = "Meld deg på";
    backButton.disabled = false;
  }
});

// «Min plan»: where a volunteer has been told they are placed, and a way to send the planners a message
// about it. Reached from the link in the «Din plassering» e-mail (see backend api/plan_link.py): the secret
// token is in the #fragment, so it is never sent to a server or written in a log. It is not a login. It can
// show this one person's published placements and send feedback about them, nothing else. The token stays in
// the address (so a reload or a bookmark keeps working) and is never stored anywhere else.
//
// Everything below is built with createElement/textContent: vakt and oppgave names come from whoever has
// admin access on the event, so they are never put in innerHTML (see the comment above oppgaveSlotOptionEl
// in signup.js).
const API_BASE_URL = window.API_BASE_URL;

const titleEl = document.getElementById("plan-title");
const introEl = document.getElementById("plan-intro");
const errorEl = document.getElementById("plan-error");
const listEl = document.getElementById("plan-list");
const noteEl = document.getElementById("plan-note");

const token = window.location.hash.replace(/^#/, "");
const MAX_MESSAGE = 1000;

const authHeaders = () => ({ Authorization: `PlanLink ${token}` });

const showError = (message) => {
  introEl.hidden = true;
  errorEl.textContent = message;
  errorEl.hidden = false;
};

const el = (tag, className, content) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
};

const dayText = (iso) => {
  const text = new Date(`${iso}T12:00:00`).toLocaleDateString("no-NO", { weekday: "long", day: "numeric", month: "long" });
  return text.charAt(0).toUpperCase() + text.slice(1);
};
const clock = (t) => t.slice(0, 5);

// What the server said (it writes these in Norwegian), else a plain fallback.
const problemText = async (response, fallback) => {
  const body = await response.json().catch(() => null);
  return (body && typeof body.detail === "string" && body.detail) || fallback;
};

// One thing they have written about a placement, and what has happened to it.
const writtenItem = (f) => {
  const row = el("li");
  row.append(el("p", "plan-meta", `Du skrev: ${f.message}`));
  if (f.reply) row.append(el("p", "me-written-reply", `Svar: ${f.reply.text}`));
  else row.append(el("p", "me-written-state", f.read ? "✓ Lest" : "Sendt"));
  return row;
};

const feedbackBox = (placement, written) => {
  const box = el("div", "plan-feedback");
  const list = el("ul", "me-written");
  list.append(...written.map(writtenItem));
  const open = el("button", "btn btn-text", "Gi tilbakemelding");
  open.type = "button";
  open.setAttribute("aria-expanded", "false");

  const form = el("form", "plan-feedback-form");
  form.hidden = true;
  const label = el("label", "signup-label", "Vil du ha en annen oppgave, eller er det noe planleggerne bør vite?");
  const textarea = el("textarea", "signup-input signup-textarea");
  textarea.maxLength = MAX_MESSAGE;
  textarea.required = true;
  textarea.rows = 4;
  const fieldId = `feedback-${placement.shift}`;
  textarea.id = fieldId;
  label.htmlFor = fieldId;
  const hint = el(
    "span",
    "signup-hint",
    "Kan du ikke komme? Meld deg av på «Min side» eller i appen, eller send e-post til post@alternativjul.no – en tilbakemelding melder deg ikke av. Ikke skriv mer om helse enn du må."
  );
  const send = el("button", "btn btn-primary", "Send");
  send.type = "submit";
  const cancel = el("button", "btn btn-text", "Avbryt");
  cancel.type = "button";
  const status = el("p", "signup-status");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");

  const buttons = el("div", "plan-feedback-buttons");
  buttons.append(send, cancel);
  form.append(label, textarea, hint, buttons);
  box.append(list, open, form, status);

  const setOpen = (value) => {
    form.hidden = !value;
    open.hidden = value;
    open.setAttribute("aria-expanded", String(value));
    if (value) textarea.focus();
  };
  open.addEventListener("click", () => {
    status.textContent = "";
    status.classList.remove("signup-error");
    setOpen(true);
  });
  cancel.addEventListener("click", () => setOpen(false));

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = textarea.value.trim();
    if (!message) return;
    send.disabled = true;
    send.textContent = "Sender …";
    status.classList.remove("signup-error");
    status.textContent = "";
    try {
      const response = await fetch(`${API_BASE_URL}/api/plan/feedback/`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ shift: placement.shift, message }),
      });
      if (!response.ok) throw new Error(await problemText(response, "Det gikk ikke. Prøv igjen."));
      list.prepend(writtenItem({ message, read: false, reply: null }));
      textarea.value = "";
      setOpen(false);
      open.textContent = "Send en til";
      status.textContent = "Takk! Planleggerne har fått meldingen din.";
    } catch (err) {
      console.error("Error sending feedback", err);
      status.classList.add("signup-error");
      status.textContent = err instanceof TypeError ? "Fikk ikke kontakt. Prøv igjen." : err.message;
    } finally {
      send.disabled = false;
      send.textContent = "Send";
    }
  });
  return box;
};

// The practical jobs (arbeidspakker) this volunteer is part of on this vakt: what each is, its tasks in order with
// the instructions, and what has been done. A leader ticks tasks off; nothing here changes them.
const workItem = (work) => {
  const item = el("article", "plan-work-item");
  const details = [];
  if (work.area) details.push(work.area);
  if (work.whole_vakt) details.push("hele vakten");
  if (work.vakter.length > 1) details.push(`går over ${work.vakter.join(" → ")}`);
  if (work.due_time) details.push(`ferdig innen ${clock(work.due_time)}`);
  item.append(el("p", "plan-work-title", work.title));
  if (details.length > 0) item.append(el("p", "plan-meta", details.join(" · ")));
  if (work.description) item.append(el("p", "plan-work-text", work.description));
  if (work.tasks.length > 0) {
    const list = el("ul", "plan-tasks");
    work.tasks.forEach((task) => {
      const row = el("li", task.done ? "plan-task plan-task-done" : "plan-task");
      const mark = el("span", "plan-task-mark", task.done ? "✓" : "○");
      mark.setAttribute("aria-label", task.done ? "Gjort" : "Ikke gjort ennå");
      const body = el("span", "plan-task-body");
      body.append(el("span", "plan-task-title", task.title));
      if (task.instructions) body.append(el("span", "plan-task-note", task.instructions));
      row.append(mark, body);
      list.append(row);
    });
    item.append(list);
  }
  return item;
};

const workSection = (placement) => {
  const section = el("div", "plan-work");
  section.append(el("h4", "plan-work-heading", "Praktiske jobber på denne vakten"));
  placement.work.forEach((work) => section.append(workItem(work)));
  return section;
};

// What the volunteers on this oppgave should know and do, written by whoever plans the event.
const instructionsBox = (text) => {
  const box = el("div", "plan-instructions");
  box.append(el("h4", "plan-work-heading", "Dette gjør du"), el("p", "plan-instructions-text", text));
  return box;
};

const placementCard = (placement, written) => {
  const card = el("article", "plan-item");
  card.append(
    el("p", "plan-when", `${dayText(placement.date)} · ${clock(placement.start_time)}–${clock(placement.end_time)}`),
    el("p", "plan-oppgave", placement.skill_name),
    el("p", "plan-meta", placement.shift_title)
  );
  if (placement.meal_start && placement.meal_end) {
    const what = placement.meal_note ? ` · ${placement.meal_note}` : "";
    card.append(el("p", "plan-meal", `Matpause ${clock(placement.meal_start)}–${clock(placement.meal_end)}${what}`));
  }
  if (placement.instructions) card.append(instructionsBox(placement.instructions));
  if (placement.work && placement.work.length > 0) card.append(workSection(placement));
  card.append(feedbackBox(placement, written));
  return card;
};

// General information for every volunteer, written by whoever plans the event: one point per line.
const showInfo = (text) => {
  const points = (text || "").split("\n").map((line) => line.trim()).filter(Boolean);
  const list = document.getElementById("plan-info-list");
  points.forEach((point) => list.append(el("li", "", point)));
  document.getElementById("plan-info").hidden = points.length === 0;
};

// Your own hotel rooms, if the organisers have booked any.
const showHotel = (rooms) => {
  const list = document.getElementById("plan-hotel-list");
  rooms.forEach((room) => {
    const parts = [room.hotel || "Hotell kommer", `${dayText(room.check_in)} til ${dayText(room.check_out).toLowerCase()}`];
    if (room.rooms > 1) parts.push(`${room.rooms} rom`);
    parts.push(room.confirmed ? "bekreftet" : "venter på bekreftelse fra hotellet");
    list.append(el("li", "", parts.join(" · ")));
  });
  document.getElementById("plan-hotel").hidden = rooms.length === 0;
};

// «Trenger du hotell?»: ask for some of the event's nights, change it or take it back.
const ANSWERS = {
  waiting: "Sendt. Vi gir beskjed når vi har svar.",
  pending: "Vi har spurt hotellet. Du får beskjed når det er bekreftet.",
  booked: "Du har fått rom.",
  declined: "Vi kunne dessverre ikke tilby rom.",
};

const showHotelRequest = (state) => {
  const section = document.getElementById("plan-hotel-ask");
  section.hidden = !state.can_ask;
  if (!state.can_ask) return;
  const asked = state.request;
  document.getElementById("hotel-ask-title").textContent = asked ? "Du har bedt om rom" : "Trenger du hotell?";
  document.getElementById("hotel-ask-answer").textContent = asked ? ANSWERS[asked.status] || "" : "";
  document.getElementById("hotel-ask-note").value = asked ? asked.note : "";
  document.getElementById("hotel-ask-save").textContent = asked ? "Lagre endring" : "Be om rom";
  document.getElementById("hotel-ask-withdraw").hidden = !asked;
  const box = document.getElementById("hotel-ask-nights");
  box.textContent = "";
  state.nights.forEach((night) => {
    const label = el("label", "signup-consent");
    const tick = el("input");
    tick.type = "checkbox";
    tick.value = night;
    tick.checked = Boolean(asked && asked.nights.includes(night));
    label.append(tick, el("span", "", `Natt til ${dayText(nextDay(night)).toLowerCase()}`));
    box.append(label);
  });
};

const nextDay = (iso) => {
  const day = new Date(`${iso}T12:00:00`);
  day.setDate(day.getDate() + 1);
  return day.toLocaleDateString("sv-SE");
};

const hotelRequest = async (method, body) => {
  const problem = document.getElementById("hotel-ask-error");
  problem.hidden = true;
  try {
    const response = await fetch(`${API_BASE_URL}/api/plan/hotel-request/`, {
      method,
      headers: { ...authHeaders(), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) throw new Error(await problemText(response, "Kunne ikke sende. Prøv igjen."));
    showHotelRequest(await response.json());
  } catch (err) {
    console.error("Error with the hotel request", err);
    if (method !== "GET") {
      problem.textContent = err.message || "Kunne ikke sende. Prøv igjen.";
      problem.hidden = false;
    }
  }
};

document.getElementById("hotel-ask-form")?.addEventListener("submit", (event) => {
  event.preventDefault();
  const nights = [...document.querySelectorAll("#hotel-ask-nights input:checked")].map((tick) => tick.value);
  hotelRequest("PUT", { nights, note: document.getElementById("hotel-ask-note").value.trim() });
});
document.getElementById("hotel-ask-withdraw")?.addEventListener("click", () => hotelRequest("DELETE"));

// Kjørelister this person has been put on: the stops in order, each ticked off when it is done.
const KINDS = { pickup: "Hente", delivery: "Ta imot", other: "Annet" };

const stopRow = (stop) => {
  const row = el("li", stop.done ? "plan-task plan-task-done" : "plan-task");
  const label = el("label", "plan-stop");
  const tick = el("input");
  tick.type = "checkbox";
  tick.checked = stop.done;
  const body = el("span", "plan-task-body");
  const when = stop.time_from ? clock(stop.time_from) + (stop.time_to ? `–${clock(stop.time_to)}` : "") : "Uten tid";
  body.append(el("span", "plan-task-title", `${when} · ${stop.place}`));
  const details = [KINDS[stop.kind], stop.address, stop.load, stop.needs_cold ? "må holdes kaldt" : ""];
  body.append(el("span", "plan-task-note", details.filter(Boolean).join(" · ")));
  if (stop.contact) body.append(el("span", "plan-task-note", `Kontakt: ${stop.contact}`));
  const problem = el("span", "signup-error");
  problem.setAttribute("role", "alert");
  problem.hidden = true;
  body.append(problem);

  tick.addEventListener("change", async () => {
    tick.disabled = true;
    problem.hidden = true;
    try {
      const response = await fetch(`${API_BASE_URL}/api/plan/drive-stop/`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ stop: stop.id, done: tick.checked }),
      });
      if (!response.ok) throw new Error(await problemText(response, "Det gikk ikke. Prøv igjen."));
      row.classList.toggle("plan-task-done", tick.checked);
    } catch (err) {
      console.error("Error ticking off a stop", err);
      tick.checked = !tick.checked;
      problem.textContent = err instanceof TypeError ? "Fikk ikke kontakt. Prøv igjen." : err.message;
      problem.hidden = false;
    } finally {
      tick.disabled = false;
    }
  });
  label.append(tick, body);
  row.append(label);
  return row;
};

const driveCard = (run) => {
  const card = el("article", "plan-item");
  card.append(
    el("p", "plan-when", `${dayText(run.date)} · kjøreliste`),
    el("p", "plan-oppgave", run.title),
    el("p", "plan-meta", [run.driver ? "Du kjører" : "Du er med", run.vehicle].filter(Boolean).join(" · "))
  );
  if (run.with.length > 0) card.append(el("p", "plan-meta", `Sammen med ${run.with.join(", ")}`));
  if (run.note) card.append(el("p", "plan-work-text", run.note));
  const list = el("ul", "plan-tasks");
  run.stops.forEach((stop) => list.append(stopRow(stop)));
  card.append(list);
  return card;
};

const showDrives = (runs) => {
  const box = document.getElementById("plan-drives");
  runs.forEach((run) => box.append(driveCard(run)));
  box.hidden = runs.length === 0;
};

const load = async () => {
  if (!token) {
    showError("Denne lenken mangler informasjon. Bruk hele lenken fra e-posten vi sendte deg.");
    return;
  }
  try {
    const response = await fetch(`${API_BASE_URL}/api/plan/`, { headers: authHeaders() });
    if (response.status === 401) {
      showError(await problemText(response, "Lenken er utløpt eller ugyldig. Bruk lenken i den nyeste e-posten du fikk."));
      return;
    }
    if (!response.ok) throw new Error(`status ${response.status}`);
    const data = await response.json();

    titleEl.textContent = data.first_name ? `Hei, ${data.first_name}!` : "Din plan";
    showInfo(data.event.volunteer_info);
    showHotel(data.hotel || []);
    hotelRequest("GET");
    const drives = data.drives || [];
    showDrives(drives);
    if (data.placements.length === 0) {
      introEl.textContent = drives.length
        ? `Du står på kjøreliste for ${data.event.title}.`
        : `Du har ingen plasser å vise for ${data.event.title} akkurat nå.`;
      // The note is about arriving for a vakt, which someone who only drives does not do.
      noteEl.hidden = drives.length > 0;
      return;
    }
    introEl.textContent = `Slik er du satt opp på ${data.event.title}.`;
    const written = data.feedback || [];
    data.placements.forEach((placement) =>
      listEl.append(placementCard(placement, written.filter((f) => f.shift === placement.shift)))
    );
    noteEl.hidden = false;
  } catch (err) {
    console.error("Error loading plan", err);
    showError("Kunne ikke laste planen akkurat nå. Prøv å laste siden på nytt.");
  }
};

load();

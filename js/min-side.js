// «Min side»: the volunteer's own vakter and profile. Everything is built with createElement/textContent, since
// titles and texts are whatever an admin has typed. Needs js/config.js and js/session.js first.
(() => {
  const byId = (id) => document.getElementById(id);
  const MONTHS = ["januar", "februar", "mars", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "desember"];
  const WEEKDAYS = ["søndag", "mandag", "tirsdag", "onsdag", "torsdag", "fredag", "lørdag"];

  const loginEl = byId("me-login");
  const contentEl = byId("me-content");
  const loadingEl = byId("me-loading");
  const errorEl = byId("me-error");
  const logoutBtn = byId("me-logout");
  const vakterStatus = byId("me-vakter-status");

  // The name tag colours, as the dashboard shows them; the server sends the Norwegian name.
  const TAG_COLOURS = {
    hvit: "#ffffff", gul: "#f2c94c", oransje: "#f2994a", "rød": "#d64545", rosa: "#f2a0c0", lilla: "#9b6bcc",
    "lyseblå": "#a9d8f5", "blå": "#3b7dd8", turkis: "#2bb5b0", "grønn": "#3fa34d", brun: "#8d6e4c", "grå": "#9a9a9a",
    svart: "#222222",
  };

  let me = null;
  let event = null; // the arrangement the website is signing up to, as the public sees it

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };

  const today = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  const dayText = (iso) => {
    const date = new Date(`${iso}T12:00:00`);
    const text = `${WEEKDAYS[date.getDay()]} ${date.getDate()}. ${MONTHS[date.getMonth()]}`;
    return text.charAt(0).toUpperCase() + text.slice(1);
  };
  const clock = (time) => time.slice(0, 5);

  const say = (message) => {
    vakterStatus.textContent = message;
    if (message) vakterStatus.scrollIntoView({ block: "nearest" });
  };

  // A change to a vakt: send it, read the vakter again, and say how it went.
  const change = async (path, options, done) => {
    say("Sender …");
    let problem = "";
    try {
      const response = await ask(path, {
        ...options,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(options.body),
      });
      if (!response.ok) problem = (await response.json().catch(() => null))?.detail || "Det gikk ikke. Prøv igjen.";
    } catch (err) {
      if (err.message === "logged out") return false;
      console.error("Error changing a vakt", err);
      problem = "Fikk ikke kontakt. Prøv igjen.";
    }
    await loadVakter().catch((err) => console.error("Error reloading vakter", err));
    say(problem || done);
    return !problem;
  };

  const showLogin = (message = "") => {
    me = null;
    loadingEl.hidden = true;
    contentEl.hidden = true;
    logoutBtn.hidden = true;
    loginEl.hidden = false;
    byId("me-title").textContent = "Min side";
    byId("me-avatar").replaceChildren();
    byId("me-avatar").hidden = true;
    byId("me-photo-preview").replaceChildren();
    byId("me-messages-list").replaceChildren();
    byId("me-messages").hidden = true;
    byId("me-login-status").textContent = message;
  };

  // A request as the volunteer. When the login is over, the page goes back to asking for it.
  const ask = async (path, options) => {
    const response = await window.Session.request(path, options);
    if (response.status === 401) {
      showLogin("Innloggingen har gått ut. Logg inn på nytt.");
      throw new Error("logged out");
    }
    return response;
  };

  const getJson = async (path) => {
    const response = await ask(path);
    if (!response.ok) throw new Error(`${path} status ${response.status}`);
    return response.json();
  };

  // ---- Mine vakter ----

  // One card per vakt, from what they signed up for, what they were told when the plan was published, and what
  // they were given at the door.
  const byVakt = (schedule) => {
    const vakter = new Map();
    const vakt = (row) => {
      if (!vakter.has(row.shift)) {
        vakter.set(row.shift, { ...row, id: row.shift, signups: [], planned: null, given: null });
      }
      return vakter.get(row.shift);
    };
    (schedule.signups || []).forEach((row) => vakt(row).signups.push(row));
    (schedule.planned || []).forEach((row) => {
      vakt(row).planned = row;
    });
    (schedule.assignments || []).forEach((row) => {
      vakt(row).given = row;
    });
    return [...vakter.values()].sort((a, b) => `${a.date} ${a.start_time}`.localeCompare(`${b.date} ${b.start_time}`));
  };

  const withdraw = async (vakt) => {
    say("Melder deg av …");
    let problem = "";
    // One at a time: the server looks at what is left on the vakt after each.
    for (const signup of vakt.signups) {
      try {
        const response = await ask(`/api/oppgave-slots/${signup.slot}/withdraw/`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ via: "web" }),
        });
        if (!response.ok) problem = (await response.json().catch(() => null))?.detail || "Kunne ikke melde deg av.";
      } catch (err) {
        if (err.message === "logged out") return;
        console.error("Error withdrawing", err);
        problem = "Fikk ikke kontakt. Prøv igjen.";
      }
    }
    await loadVakter().catch((err) => console.error("Error reloading vakter", err));
    say(problem || `Du er meldt av ${vakt.shift_title}.`);
  };

  const withdrawControls = (vakt) => {
    const wrap = el("div", "me-withdraw");
    const start = el("button", "btn btn-text signup-link", "Meld meg av vakten");
    start.type = "button";
    const confirmBox = el("div", "me-confirm");
    confirmBox.hidden = true;
    confirmBox.append(el("p", null, "Vi regner med deg. Vil du virkelig melde deg av denne vakten?"));
    const yes = el("button", "btn btn-primary", "Ja, meld meg av");
    yes.type = "button";
    const no = el("button", "btn btn-text", "Nei, behold vakten");
    no.type = "button";
    confirmBox.append(yes, no);
    const toggle = (asking) => {
      confirmBox.hidden = !asking;
      start.hidden = asking;
      (asking ? no : start).focus();
    };
    start.addEventListener("click", () => toggle(true));
    no.addEventListener("click", () => toggle(false));
    yes.addEventListener("click", () => {
      yes.disabled = true;
      no.disabled = true;
      withdraw(vakt);
    });
    wrap.append(start, confirmBox);
    return wrap;
  };

  // Where a signup is binding: a request with a message, which we answer. They stay on the vakt until then.
  const sendRequest = (vakt, method, message, done) =>
    change(`/api/shifts/${vakt.id}/cancel-request/`, { method, body: { message, via: "web" } }, done);

  const requestControls = (vakt, request) => {
    const wrap = el("div", "me-withdraw");
    if (request) {
      wrap.append(el("p", "me-request", "Du har bedt om å bli meldt av. Du står på vakten til vi har svart."));
      wrap.append(el("p", "me-meta", `Du skrev: ${request.message}`));
      const back = el("button", "btn btn-text signup-link", "Trekk forespørselen");
      back.type = "button";
      back.addEventListener("click", () => {
        back.disabled = true;
        sendRequest(vakt, "DELETE", "", `Forespørselen er trukket. Du står på ${vakt.shift_title}.`);
      });
      wrap.append(back);
      return wrap;
    }

    wrap.append(
      messageForm({
        id: `me-reason-${vakt.id}`,
        open: "Jeg kan ikke komme",
        question: "Hvorfor kan du ikke komme?",
        hint: "Påmeldingen er bindende. Du står på vakten til vi har svart deg.",
        submit: "Send forespørsel",
        send: (text) => sendRequest(vakt, "POST", text, "Forespørselen er sendt. Du får beskjed når vi har svart."),
      })
    );
    return wrap;
  };

  // A link that opens a form with one text field.
  const messageForm = ({ id, open: openText, question, hint: hintText, submit, send: sendText }) => {
    const wrap = el("div", "me-withdraw");
    const start = el("button", "btn btn-text signup-link", openText);
    start.type = "button";
    const form = el("form", "me-request-form");
    form.hidden = true;
    const label = el("label", "signup-label", question);
    const text = el("textarea", "signup-input signup-textarea");
    text.id = id;
    text.required = true;
    text.maxLength = 1000;
    label.htmlFor = id;
    const send = el("button", "btn btn-primary", submit);
    send.type = "submit";
    const cancel = el("button", "btn btn-text", "Avbryt");
    cancel.type = "button";
    const buttons = el("div", "me-confirm");
    buttons.append(send, cancel);
    form.append(label, text, el("p", "signup-hint", hintText), buttons);
    const toggle = (asking) => {
      form.hidden = !asking;
      start.hidden = asking;
      (asking ? text : start).focus();
    };
    start.addEventListener("click", () => toggle(true));
    cancel.addEventListener("click", () => toggle(false));
    form.addEventListener("submit", (submitted) => {
      submitted.preventDefault();
      if (!text.value.trim()) {
        text.value = "";
        form.reportValidity();
        return;
      }
      send.disabled = true;
      sendText(text.value.trim());
    });
    wrap.append(start, form);
    return wrap;
  };

  // Changing which oppgaver one wants on a vakt, first choice first. Null when there is nothing to choose between.
  const oppgaveControls = (vakt) => {
    const slots = (event.oppgave_slots || []).filter((slot) => slot.shift === vakt.id);
    if (slots.length < 2) return null;
    const specific = slots.filter((slot) => !slot.is_flexible);
    const flexible = slots.find((slot) => slot.is_flexible);
    const limit = event.max_oppgaver_per_vakt || specific.length;
    const held = new Set(vakt.signups.map((s) => s.slot));
    let picked = [...vakt.signups]
      .filter((s) => !s.is_flexible)
      .sort((a, b) => a.choice - b.choice)
      .map((s) => s.slot);

    const wrap = el("div", "me-withdraw");
    const start = el("button", "btn btn-text signup-link", "Endre oppgaver");
    start.type = "button";
    const form = el("form", "me-request-form");
    form.hidden = true;
    form.append(
      el("p", "signup-hint", limit < specific.length ? `Velg inntil ${limit}, den du helst vil ha først.` : "Velg i den rekkefølgen du helst vil ha dem.")
    );

    const option = (slot, name) => {
      const label = el("label", "me-option");
      const box = el("input");
      box.type = "checkbox";
      const body = el("span", "me-option-body");
      body.append(el("strong", null, name));
      if (slot.skill_summary && !slot.is_flexible) body.append(el("span", "me-meta", slot.skill_summary));
      const number = el("span", "me-option-number");
      label.append(box, body, number);
      form.append(label);
      return { slot, box, number, label };
    };
    const options = specific.map((slot) =>
      option(slot, slot.is_full && !held.has(slot.id) ? `${slot.skill_name} (full)` : slot.skill_name)
    );
    const anything = flexible ? option(flexible, flexible.skill_name) : null;
    if (anything) anything.box.checked = held.has(flexible.id);

    const paint = () => {
      options.forEach(({ slot, box, number }) => {
        const place = picked.indexOf(slot.id);
        box.checked = place >= 0;
        number.textContent = place >= 0 ? `${place + 1}.` : "";
        box.disabled = place < 0 && (picked.length >= limit || (slot.is_full && !held.has(slot.id)));
      });
    };
    options.forEach(({ slot, box }) =>
      box.addEventListener("change", () => {
        picked = box.checked ? [...picked, slot.id] : picked.filter((id) => id !== slot.id);
        paint();
      })
    );
    paint();

    const save = el("button", "btn btn-primary", "Lagre oppgavene");
    save.type = "submit";
    const cancel = el("button", "btn btn-text", "Avbryt");
    cancel.type = "button";
    const buttons = el("div", "me-confirm");
    buttons.append(save, cancel);
    form.append(buttons);
    start.addEventListener("click", () => {
      form.hidden = false;
      start.hidden = true;
      form.querySelector("input:not(:disabled)")?.focus();
    });
    cancel.addEventListener("click", () => loadVakter().catch((err) => console.error("Error reloading vakter", err)));
    form.addEventListener("submit", (submitted) => {
      submitted.preventDefault();
      const flex = Boolean(anything?.box.checked);
      if (!picked.length && !flex) {
        say("Velg minst én oppgave.");
        return;
      }
      save.disabled = true;
      change(
        `/api/shifts/${vakt.id}/my-oppgaver/`,
        { method: "PUT", body: { slots: picked, flexible: flex, via: "web" } },
        `Oppgavene dine på ${vakt.shift_title} er lagret.`
      );
    });
    wrap.append(start, form);
    return wrap;
  };

  // A tilbakemelding changes no signup, so where there is a button for that, the form says which.
  const feedbackControls = (vakt, leaving) => {
    const button = leaving.binding ? "Jeg kan ikke komme" : "Meld meg av vakten";
    const canLeave = vakt.signups.length && !(leaving.binding && leaving.requests[vakt.id]);
    return messageForm({
      id: `me-feedback-${vakt.id}`,
      open: "Gi tilbakemelding på plasseringen",
      question: "Hva vil du si til oss?",
      hint: canLeave
        ? `De som planlegger vakten leser det. Kan du ikke komme? Bruk «${button}» – en tilbakemelding melder deg ikke av.`
        : "De som planlegger vakten leser det.",
      submit: "Send",
      send: (message) =>
        change(
          `/api/events/${event.id}/feedback/`,
          { method: "POST", body: { shift: vakt.id, message } },
          "Takk, tilbakemeldingen er sendt."
        ),
    });
  };

  // What one has written about the placement, and what has happened to it.
  const writtenList = (items) => {
    const list = el("ul", "me-written");
    items.forEach((f) => {
      const row = el("li");
      row.append(el("p", "me-meta", `Du skrev: ${f.message}`));
      if (f.reply) row.append(el("p", "me-written-reply", `Svar: ${f.reply.text}`));
      else row.append(el("p", "me-written-state", f.read ? "✓ Lest" : "Sendt"));
      list.append(row);
    });
    return list;
  };

  const colourTag = (name) => {
    if (!TAG_COLOURS[name]) return null;
    const tag = el("p", "me-meta me-colour");
    const dot = el("span", "me-colour-dot");
    dot.style.background = TAG_COLOURS[name];
    dot.setAttribute("aria-hidden", "true");
    tag.append(dot, document.createTextNode(`${name.charAt(0).toUpperCase()}${name.slice(1)} navneskilt`));
    return tag;
  };

  const vaktCard = (vakt, leaving, written) => {
    const item = el("li", "me-vakt");
    item.append(el("h4", null, vakt.shift_title));
    item.append(el("p", "me-when", `${dayText(vakt.date)} · ${clock(vakt.start_time)}–${clock(vakt.end_time)}`));

    if (vakt.signups.length) {
      const waiting = vakt.signups[0].approval === "waiting";
      item.append(el("p", waiting ? "me-badge me-badge-waiting" : "me-badge", waiting ? "Venter på godkjenning" : "Godkjent"));
    }

    const placed = vakt.given || vakt.planned;
    if (placed) {
      item.append(el("p", "me-placed", `Du er satt på ${placed.skill_name}`));
      const tag = colourTag(placed.color);
      if (tag) item.append(tag);
      if (placed.instructions) {
        const details = el("details", "me-instructions");
        details.append(el("summary", null, "Slik gjør du oppgaven"), el("p", null, placed.instructions));
        item.append(details);
      }
    }
    if (vakt.given?.leaders?.length) item.append(el("p", "me-meta", `Oppgaveleder: ${vakt.given.leaders.join(", ")}`));

    if (vakt.signups.length) {
      const wishes = vakt.signups.map((s) => (s.choice ? `${s.choice}. ${s.skill_name}` : s.skill_name));
      item.append(el("p", "me-meta", `Du har valgt: ${wishes.join(" · ")}`));
    }
    if (vakt.meal_start) {
      const span = `${clock(vakt.meal_start)}${vakt.meal_end ? `–${clock(vakt.meal_end)}` : ""}`;
      item.append(el("p", "me-meta", `Matpause ${span}${vakt.meal_note ? ` · ${vakt.meal_note}` : ""}`));
    }

    // Feedback is on what they were told when the plan was published.
    if (written.length) item.append(writtenList(written));
    if (vakt.planned) item.append(feedbackControls(vakt, leaving));
    if (vakt.signups.length) {
      const oppgaver = oppgaveControls(vakt);
      if (oppgaver) item.append(oppgaver);
      item.append(leaving.binding ? requestControls(vakt, leaving.requests[vakt.id]) : withdrawControls(vakt));
    }
    return item;
  };

  const loadVakter = async () => {
    // The public event too: what can be chosen on each vakt, and which oppgaver are full now.
    const current = await fetch(`${window.API_BASE_URL}/api/public/event/`);
    if (current.ok) event = await current.json();
    const schedule = await getJson(`/api/events/${event.id}/my-schedule/`);
    const now = today();
    const coming = byVakt(schedule).filter((v) => v.date >= now);

    const leaving = { binding: schedule.cancel_needs_approval === true, requests: schedule.cancel_requests || {} };
    const written = schedule.feedback || [];
    const cards = coming.map((v) => vaktCard(v, leaving, written.filter((f) => f.shift === v.id)));
    byId("me-next").replaceChildren(...cards.slice(0, 1));
    byId("me-vakter").replaceChildren(...cards.slice(1));
    byId("me-later").hidden = cards.length < 2;
    const none = byId("me-no-vakter");
    none.textContent = "Du har ingen kommende vakter.";
    none.hidden = coming.length > 0;

    const info = (schedule.volunteer_info || "").trim();
    byId("me-info").hidden = !info;
    byId("me-info-text").textContent = info;
    byId("me-map").hidden = schedule.map !== true;
  };

  // ---- The map of the house ----
  // The page comes from the server, only for those who may see it, and runs in a sandboxed frame where it cannot
  // reach this page or the login. Here it is only looked at.
  byId("me-map-open").addEventListener("click", async () => {
    const button = byId("me-map-open");
    const status = byId("me-map-status");
    button.disabled = true;
    status.textContent = "Henter kartet …";
    try {
      const map = await getJson(`/api/events/${event.id}/map/?les=1`);
      const frame = el("iframe", "me-map-view");
      frame.title = "Kart over huset";
      frame.setAttribute("sandbox", "allow-scripts");
      frame.srcdoc = map.html;
      byId("me-map-frame").replaceChildren(frame);
      button.hidden = true;
      status.textContent = "";
    } catch {
      status.textContent = "Kunne ikke hente kartet. Prøv igjen.";
      button.disabled = false;
    }
  });

  // ---- Julene dine ----

  const achievementItem = (a) => {
    const item = el("li", a.earned_on ? "me-achievement me-achievement-earned" : "me-achievement");
    if (a.rare) item.classList.add("me-achievement-rare");
    item.append(el("strong", null, a.title));
    item.append(el("span", null, a.description));
    let state = a.goal > 1 ? `${a.progress} av ${a.goal}` : "Ikke ennå";
    if (a.earned_on) state = `Oppnådd ${a.earned_on.slice(0, 4)}`;
    item.append(el("span", "me-achievement-state", state));
    return item;
  };

  const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;

  // What one has done: the numbers, then how often each oppgave, then the rest.
  const showTotals = (totals) => {
    byId("me-history-totals").textContent = totals.vakter
      ? "Dette har du gjort. Timene er regnet etter vaktplanen."
      : "Her samles vaktene du har møtt på. Den første kommer etter at du har sjekket inn.";

    const numbers = totals.vakter
      ? [
          [totals.vakter, totals.vakter === 1 ? "vakt" : "vakter"],
          [totals.days, totals.days === 1 ? "dag" : "dager"],
          [totals.hours, totals.hours === 1 ? "time" : "timer"],
          [totals.juler, totals.juler === 1 ? "jul" : "juler"],
        ]
      : [];
    byId("me-history-numbers").replaceChildren(
      ...numbers.map(([value, label]) => {
        const item = el("li");
        item.append(el("strong", null, String(value)), el("span", null, label));
        return item;
      })
    );

    const done = totals.oppgaver.map((o) => `${o.name}: ${many(o.count, "vakt", "vakter")}`);
    if (totals.tasks_done) done.push(`${many(totals.tasks_done, "punkt", "punkter")} huket av i arbeidspakkene`);
    if (totals.drive_stops) done.push(`${totals.drive_stops} stopp fullført på kjøreliste`);
    byId("me-history-done").replaceChildren(...done.map((line) => el("li", null, line)));
  };

  const loadHistory = async () => {
    const data = await getJson("/api/users/me/history/");
    showTotals(data.totals);

    // What is earned first, then what is closest, and the hard one last.
    const sorted = [...data.achievements].sort(
      (a, b) =>
        Boolean(a.rare) - Boolean(b.rare) ||
        Boolean(b.earned_on) - Boolean(a.earned_on) ||
        b.progress / b.goal - a.progress / a.goal
    );
    byId("me-achievements").replaceChildren(...sorted.map(achievementItem));

    byId("me-years").replaceChildren(
      ...data.years.map(({ year, vakter: list, days, hours, oppgaver }) => {
        const details = el("details", "me-past");
        const summary = [many(list.length, "vakt", "vakter"), many(days, "dag", "dager"), many(hours, "time", "timer")];
        details.append(el("summary", null, `${year}: ${summary.join(" · ")}`));
        if (oppgaver.length) {
          details.append(el("p", "me-meta", oppgaver.map((o) => `${o.name} ${o.count}`).join(" · ")));
        }
        const rows = el("ul", "me-year");
        list.forEach((v) => {
          const time = v.start_time && v.end_time ? `${v.start_time}–${v.end_time}` : null;
          rows.append(el("li", null, [dayText(v.date), v.shift_title, time, v.oppgave].filter(Boolean).join(" · ")));
        });
        details.append(rows);
        return details;
      })
    );
    byId("me-history").hidden = false;
  };

  // ---- Beskjeder ----

  const sentText = (iso) => {
    const sent = new Date(iso);
    const pad = (n) => String(n).padStart(2, "0");
    const day = dayText(`${sent.getFullYear()}-${pad(sent.getMonth() + 1)}-${pad(sent.getDate())}`);
    return `${day} kl. ${pad(sent.getHours())}:${pad(sent.getMinutes())}`;
  };

  const messageItem = (message) => {
    const item = el("li", message.unread ? "me-message me-message-new" : "me-message");
    const heading = el("h4", null, message.title);
    if (message.unread) heading.append(" ", el("span", "me-badge", "Ny"));
    item.append(heading, el("p", "me-meta", sentText(message.created_at)), el("p", "me-message-body", message.body));
    return item;
  };

  // The newest few, and every new one; the rest behind «Vis alle». Above «Neste vakt» while something is new.
  const loadMessages = async () => {
    const { unread, messages } = await getJson("/api/users/me/messages/");
    const section = byId("me-messages");
    const list = byId("me-messages-list");
    const all = byId("me-messages-all");
    const items = messages.map(messageItem);
    const shown = Math.max(3, Math.min(unread, items.length));
    list.replaceChildren(...items.slice(0, shown));
    all.hidden = items.length <= shown;
    all.textContent = `Vis alle (${items.length})`;
    all.onclick = () => {
      list.replaceChildren(...items);
      all.hidden = true;
    };
    byId("me-messages-none").hidden = items.length > 0;
    section.classList.toggle("me-next", unread > 0);
    contentEl.insertBefore(section, unread > 0 ? contentEl.querySelector(".me-next:not(#me-messages)") : byId("me-app"));
    section.hidden = false;
    // Shown is read. What arrives meanwhile stays new.
    if (unread > 0) {
      await ask("/api/users/me/messages/read/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ up_to: messages[0].id }),
      });
    }
  };

  // ---- The app ----

  // Only once there is somewhere to download it from.
  const showApp = () => {
    const links = [["Last ned til iPhone", event?.app_ios_url], ["Last ned til Android", event?.app_android_url]]
      .filter(([, url]) => url?.startsWith("https://"))
      .map(([label, url]) => {
        const link = el("a", "btn btn-primary", label);
        link.href = url;
        link.rel = "noopener";
        return link;
      });
    byId("me-app-links").replaceChildren(...links);
    byId("me-app-push").hidden = !event?.app_push;
    byId("me-app").hidden = links.length === 0;
  };

  // ---- Profilbildet ----

  // Their picture, or their initials (two characters at most) when there is none.
  const initials = (person) => {
    const name = `${person.first_name?.trim()?.[0] || ""}${person.last_name?.trim()?.[0] || ""}`;
    return (name || person.email?.[0] || "?").toUpperCase();
  };

  const drawAvatar = (box) => {
    if (me.photo) {
      const picture = el("img");
      picture.src = me.photo;
      picture.alt = "";
      box.replaceChildren(picture);
    } else {
      box.replaceChildren(document.createTextNode(initials(me)));
    }
  };

  const showPhoto = () => {
    drawAvatar(byId("me-avatar"));
    drawAvatar(byId("me-photo-preview"));
    byId("me-avatar").hidden = false;
    byId("me-photo-pick").textContent = me.photo ? "Bytt bilde" : "Last opp bilde";
    byId("me-photo-remove").hidden = !me.photo;
  };

  const changePhoto = async (options, busy, done) => {
    const status = byId("me-photo-status");
    const file = byId("me-photo-file");
    const remove = byId("me-photo-remove");
    file.disabled = remove.disabled = true;
    status.textContent = busy;
    try {
      const response = await ask(`/api/users/${me.id}/photo/`, options);
      const reply = response.status === 204 ? null : await response.json().catch(() => null);
      if (!response.ok) {
        status.textContent = reply?.detail || "Det gikk ikke. Prøv igjen.";
        return;
      }
      me.photo = reply?.photo ?? null;
      showPhoto();
      status.textContent = done;
    } catch (err) {
      if (err.message === "logged out") return;
      console.error("Error changing the profile picture", err);
      status.textContent = "Fikk ikke kontakt. Prøv igjen.";
    } finally {
      file.disabled = remove.disabled = false;
    }
  };

  byId("me-photo-file").addEventListener("change", (changed) => {
    const picked = changed.target.files?.[0];
    changed.target.value = "";
    if (!picked) return;
    const body = new FormData();
    body.append("photo", picked);
    changePhoto({ method: "POST", body }, "Laster opp …", "Bildet er lagret.");
  });

  byId("me-photo-remove").addEventListener("click", () =>
    changePhoto({ method: "DELETE" }, "Fjerner …", "Bildet er fjernet.")
  );

  // ---- Profilen min ----

  const FIELDS = {
    first_name: "me-first-name",
    last_name: "me-last-name",
    phone: "me-phone",
    birthdate: "me-birthdate",
    address: "me-address",
    experience_notes: "me-qualifications",
    about: "me-about",
  };

  const fillProfile = () => {
    Object.entries(FIELDS).forEach(([field, id]) => {
      byId(id).value = me[field] || "";
    });
    byId("me-own-email").value = me.email || "";
    byId("me-title").textContent = me.first_name ? `Hei, ${me.first_name}` : "Min side";
    showPhoto();
  };

  byId("me-profile-form").addEventListener("submit", async (submitted) => {
    submitted.preventDefault();
    const status = byId("me-save-status");
    const button = byId("me-save");
    const body = Object.fromEntries(Object.entries(FIELDS).map(([field, id]) => [field, byId(id).value.trim()]));
    body.birthdate ||= null;
    button.disabled = true;
    status.textContent = "Lagrer …";
    try {
      const response = await ask(`/api/users/${me.id}/`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const reply = await response.json().catch(() => null);
      if (!response.ok) {
        const fieldError = Object.keys(FIELDS).map((field) => reply?.[field]?.[0]).find(Boolean);
        status.textContent = fieldError || reply?.detail || "Kunne ikke lagre. Prøv igjen.";
        return;
      }
      me = reply;
      fillProfile();
      status.textContent = "Lagret.";
    } catch (err) {
      if (err.message === "logged out") return;
      console.error("Error saving profile", err);
      status.textContent = "Fikk ikke kontakt. Prøv igjen.";
    } finally {
      button.disabled = false;
    }
  });

  // ---- Logging in and out ----

  const sendPasswordLink = async (email, outEl, button) => {
    if (!email) {
      outEl.textContent = "Fyll ut e-postadressen din først.";
      return;
    }
    button.disabled = true;
    outEl.textContent = "Sender …";
    try {
      const response = await fetch(`${window.API_BASE_URL}/api/password-setup/request/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (response.status === 429) {
        outEl.textContent = "Du har bedt om flere lenker på kort tid. Vent litt, og prøv igjen.";
        return;
      }
      if (!response.ok) throw new Error(`status ${response.status}`);
      outEl.textContent = `Har ${email} en konto hos oss, har vi nå sendt en lenke dit.`;
    } catch (err) {
      console.error("Error requesting password link", err);
      outEl.textContent = "Kunne ikke sende lenken. Prøv igjen.";
    } finally {
      button.disabled = false;
    }
  };

  byId("me-send-link").addEventListener("click", (clicked) =>
    sendPasswordLink(byId("me-email").value.trim(), byId("me-link-status"), clicked.currentTarget)
  );
  byId("me-change-password").addEventListener("click", (clicked) =>
    sendPasswordLink(me.email, byId("me-password-status"), clicked.currentTarget)
  );

  const open = async () => {
    loginEl.hidden = true;
    errorEl.hidden = true;
    loadingEl.hidden = false;
    try {
      me = await getJson("/api/users/me/");
      fillProfile();

      // The arrangement the website is signing up to. With none, there is only the profile to show.
      const current = await fetch(`${window.API_BASE_URL}/api/public/event/`);
      if (!current.ok && current.status !== 404) throw new Error(`event status ${current.status}`);
      event = current.ok ? await current.json() : null;
      if (event) await loadVakter();
      else byId("me-no-vakter").hidden = false;
      byId("me-more").hidden = !event;
      showApp();
      // The page works without the beskjeder too.
      await loadMessages().catch((err) => console.error("Error loading messages", err));
      // The history is a nicety: the page works without it.
      await loadHistory().catch((err) => console.error("Error loading history", err));

      loadingEl.hidden = true;
      contentEl.hidden = false;
      logoutBtn.hidden = false;
    } catch (err) {
      if (err.message === "logged out") return;
      console.error("Error loading Min side", err);
      loadingEl.hidden = true;
      logoutBtn.hidden = false;
      errorEl.hidden = false;
      errorEl.textContent = "Kunne ikke hente siden din akkurat nå. Prøv å laste den på nytt.";
    }
  };

  byId("me-login-form").addEventListener("submit", async (submitted) => {
    submitted.preventDefault();
    const status = byId("me-login-status");
    const button = byId("me-login-submit");
    button.disabled = true;
    status.textContent = "Logger inn …";
    try {
      await window.Session.login(byId("me-email").value.trim(), byId("me-password").value);
      byId("me-password").value = "";
      status.textContent = "";
      await open();
    } catch (err) {
      console.error("Error logging in", err);
      status.textContent = err instanceof TypeError ? "Fikk ikke kontakt. Prøv igjen." : err.message;
    } finally {
      button.disabled = false;
    }
  });

  logoutBtn.addEventListener("click", () => {
    window.Session.clear();
    window.location.reload();
  });

  if (window.Session.loggedIn()) open();
  else showLogin();
})();

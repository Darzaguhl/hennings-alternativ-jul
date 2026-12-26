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

  let me = null;
  let eventId = null;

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

  const showLogin = (message = "") => {
    me = null;
    loadingEl.hidden = true;
    contentEl.hidden = true;
    logoutBtn.hidden = true;
    loginEl.hidden = false;
    byId("me-title").textContent = "Min side";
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
    vakterStatus.textContent = "Melder deg av …";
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
    vakterStatus.textContent = problem || `Du er meldt av ${vakt.shift_title}.`;
    vakterStatus.scrollIntoView({ block: "nearest" });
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
  const sendRequest = async (vakt, method, message, done) => {
    vakterStatus.textContent = "Sender …";
    let problem = "";
    try {
      const response = await ask(`/api/shifts/${vakt.id}/cancel-request/`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, via: "web" }),
      });
      if (!response.ok) problem = (await response.json().catch(() => null))?.detail || "Det gikk ikke. Prøv igjen.";
    } catch (err) {
      if (err.message === "logged out") return;
      console.error("Error with cancel request", err);
      problem = "Fikk ikke kontakt. Prøv igjen.";
    }
    await loadVakter().catch((err) => console.error("Error reloading vakter", err));
    vakterStatus.textContent = problem || done;
    vakterStatus.scrollIntoView({ block: "nearest" });
  };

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

    const start = el("button", "btn btn-text signup-link", "Jeg kan ikke komme");
    start.type = "button";
    const form = el("form", "me-request-form");
    form.hidden = true;
    const label = el("label", "signup-label", "Hvorfor kan du ikke komme?");
    const text = el("textarea", "signup-input signup-textarea");
    text.id = `me-reason-${vakt.id}`;
    text.required = true;
    text.maxLength = 1000;
    label.htmlFor = text.id;
    const hint = el("p", "signup-hint", "Påmeldingen er bindende. Du står på vakten til vi har svart deg.");
    const send = el("button", "btn btn-primary", "Send forespørsel");
    send.type = "submit";
    const cancel = el("button", "btn btn-text", "Avbryt");
    cancel.type = "button";
    const buttons = el("div", "me-confirm");
    buttons.append(send, cancel);
    form.append(label, text, hint, buttons);
    const toggle = (asking) => {
      form.hidden = !asking;
      start.hidden = asking;
      (asking ? text : start).focus();
    };
    start.addEventListener("click", () => toggle(true));
    cancel.addEventListener("click", () => toggle(false));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!text.value.trim()) {
        text.value = "";
        form.reportValidity();
        return;
      }
      send.disabled = true;
      sendRequest(vakt, "POST", text.value.trim(), "Forespørselen er sendt. Du får beskjed når vi har svart.");
    });
    wrap.append(start, form);
    return wrap;
  };

  const vaktCard = (vakt, past, leaving) => {
    const item = el("li", "me-vakt");
    item.append(el("h4", null, vakt.shift_title));
    item.append(el("p", "me-when", `${dayText(vakt.date)} · ${clock(vakt.start_time)}–${clock(vakt.end_time)}`));

    if (vakt.signups.length && !past) {
      const waiting = vakt.signups[0].approval === "waiting";
      item.append(el("p", waiting ? "me-badge me-badge-waiting" : "me-badge", waiting ? "Venter på godkjenning" : "Godkjent"));
    }

    const placed = vakt.given || vakt.planned;
    if (placed) {
      item.append(el("p", "me-placed", `${past ? "Du var" : "Du er satt"} på ${placed.skill_name}`));
      if (!past && placed.instructions) {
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

    if (!past) {
      if (vakt.meal_start) {
        const span = `${clock(vakt.meal_start)}${vakt.meal_end ? `–${clock(vakt.meal_end)}` : ""}`;
        item.append(el("p", "me-meta", `Matpause ${span}${vakt.meal_note ? ` · ${vakt.meal_note}` : ""}`));
      }
      if (vakt.signups.length) {
        item.append(leaving.binding ? requestControls(vakt, leaving.requests[vakt.id]) : withdrawControls(vakt));
      }
    }
    return item;
  };

  const loadVakter = async () => {
    const schedule = await getJson(`/api/events/${eventId}/my-schedule/`);
    const vakter = byVakt(schedule);
    const now = today();
    const coming = vakter.filter((v) => v.date >= now);
    const past = vakter.filter((v) => v.date < now);

    const leaving = { binding: schedule.cancel_needs_approval === true, requests: schedule.cancel_requests || {} };
    byId("me-vakter").replaceChildren(...coming.map((v) => vaktCard(v, false, leaving)));
    byId("me-past-vakter").replaceChildren(...past.map((v) => vaktCard(v, true, leaving)));
    byId("me-past").hidden = past.length === 0;
    const none = byId("me-no-vakter");
    none.textContent = past.length ? "Du har ingen kommende vakter." : "Du er ikke meldt på noen vakter ennå.";
    none.hidden = coming.length > 0;

    const info = (schedule.volunteer_info || "").trim();
    byId("me-info").hidden = !info;
    byId("me-info-text").textContent = info;
  };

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
    const years = byId("me-years");
    years.hidden = !me.participation_years?.length;
    years.textContent = years.hidden ? "" : `Du har tidligere vært med i: ${me.participation_years.join(", ")}.`;
  };

  byId("me-profile-form").addEventListener("submit", async (event) => {
    event.preventDefault();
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

  byId("me-send-link").addEventListener("click", (event) =>
    sendPasswordLink(byId("me-email").value.trim(), byId("me-link-status"), event.currentTarget)
  );
  byId("me-change-password").addEventListener("click", (event) =>
    sendPasswordLink(me.email, byId("me-password-status"), event.currentTarget)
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
      eventId = current.ok ? (await current.json()).id : null;
      if (eventId) await loadVakter();
      else byId("me-no-vakter").hidden = false;
      byId("me-more").hidden = !eventId;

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

  byId("me-login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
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

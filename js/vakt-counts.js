// index.html only: the number signed up beside each row under «Vakter». The rows are written by hand, and each
// says which vakter it covers (data-vakter="1.A,1.B"); a vakt is matched on the code its title starts with.
// Without an answer from the server, or when the arrangement hides the numbers, the section stays as written.
(async () => {
  const groups = document.querySelector("#vakter .vakt-groups");
  if (!groups) return;

  let event;
  try {
    const response = await fetch(`${window.API_BASE_URL}/api/public/event/`);
    if (!response.ok) return;
    event = await response.json();
  } catch (err) {
    console.error("Error loading vakt numbers", err);
    return;
  }

  const byCode = new Map();
  (event.shifts || []).forEach((shift) => {
    const code = shift.title.match(/^Vakt\s+(\d+(?:\.[A-Z])?)/i)?.[1];
    if (code) byCode.set(code.toUpperCase(), shift);
  });

  const word = event.vakt_counts_mode === "approved" ? "godkjent" : "påmeldt";
  const known = (value) => value !== null && value !== undefined;
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };

  groups.querySelectorAll("li[data-vakter]").forEach((row) => {
    const codes = row.dataset.vakter.split(",");
    const lines = [];
    const oppgaver = [];
    codes.forEach((code) => {
      const shift = byCode.get(code);
      if (!shift) return;
      const prefix = codes.length > 1 ? `${code}: ` : "";

      if (known(shift.signed_up)) {
        const missing = shift.needed ? Math.max(shift.needed - shift.signed_up, 0) : 0;
        const count = shift.needed ? `${shift.signed_up} av ${shift.needed} ${word}` : `${shift.signed_up} ${word}`;
        lines.push(el("span", missing ? "vakt-count-missing" : "", `${prefix}${count}${missing ? ` · mangler ${missing}` : ""}`));
      }

      // «Hva som helst» only once somebody is on it, and last: without it a vakt where people chose only that reads as
      // empty on every oppgave. Someone who chose oppgaver as well is counted in both places.
      const slots = (event.oppgave_slots || [])
        .filter((slot) => slot.shift === shift.id && known(slot.signup_count) && (!slot.is_flexible || slot.signup_count > 0))
        .sort((a, b) => a.is_flexible - b.is_flexible);
      if (slots.length) {
        oppgaver.push(el("span", "vakt-oppgaver", `${prefix}${slots.map((s) => `${s.skill_name} ${s.signup_count}`).join(" · ")}`));
      }
    });

    if (!lines.length && !oppgaver.length) return;
    const count = el("span", "vakt-count", "");
    count.append(...lines);
    row.append(count);
    if (oppgaver.length) row.querySelector(".vakt-desc").append(...oppgaver);
    groups.classList.add("has-counts");
  });
})();

// The volunteer's login on this site, shared by «Min side» and the signup page. It is kept in sessionStorage: it
// lasts as long as the tab, so a shared computer forgets it when the tab is closed. Needs js/config.js first.
window.Session = (() => {
  const KEY = "haj-login";
  const api = window.API_BASE_URL;
  let memory = null; // for a browser that refuses storage

  const read = () => {
    try {
      return JSON.parse(sessionStorage.getItem(KEY)) || memory;
    } catch {
      return memory;
    }
  };

  const save = ({ access, refresh }) => {
    memory = { access, refresh };
    try {
      sessionStorage.setItem(KEY, JSON.stringify(memory));
    } catch {
      /* stays in memory */
    }
  };

  const clear = () => {
    memory = null;
    try {
      sessionStorage.removeItem(KEY);
    } catch {
      /* nothing stored */
    }
  };

  const post = (path, body) =>
    fetch(`${api}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  const login = async (email, password) => {
    const response = await post("/api/token/", { email, password });
    if (response.status === 429) throw new Error("For mange forsøk på kort tid. Vent litt, og prøv igjen.");
    if (response.status === 400 || response.status === 401) throw new Error("Feil e-post eller passord.");
    if (!response.ok) throw new Error("Kunne ikke logge inn akkurat nå. Prøv igjen.");
    const tokens = await response.json();
    save(tokens);
    return tokens.access;
  };

  // A refresh token works once, so requests that run out at the same time share one renewal.
  let renewing = null;
  const renew = () => {
    renewing ||= (async () => {
      const refresh = read()?.refresh;
      if (!refresh) return null;
      const response = await post("/api/token/refresh/", { refresh });
      if (response.status === 401 || response.status === 400) {
        clear();
        return null;
      }
      if (!response.ok) throw new Error(`refresh status ${response.status}`);
      const tokens = await response.json();
      save({ access: tokens.access, refresh: tokens.refresh || refresh });
      return tokens.access;
    })().finally(() => {
      renewing = null;
    });
    return renewing;
  };

  // fetch() as the logged-in volunteer. A 401 that is still there after renewing means the login is over.
  const request = async (path, options = {}) => {
    const send = (access) =>
      fetch(`${api}${path}`, { ...options, headers: { ...options.headers, Authorization: `Bearer ${access}` } });
    let response = await send(read()?.access);
    if (response.status === 401) {
      const access = await renew();
      if (access) response = await send(access);
      if (response.status === 401) clear();
    }
    return response;
  };

  return { save, clear, login, renew, request, loggedIn: () => Boolean(read()?.refresh) };
})();

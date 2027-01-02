// The page the newsletter's confirmation e-mail leads to. The signed token is after the #, so it is not written into
// any server's log. Nothing happens until the button is pressed, since mail filters open links on their own.
const token = window.location.hash.slice(1);
const introEl = document.getElementById('confirm-intro');
const buttonEl = document.getElementById('confirm-button');
const statusEl = document.getElementById('confirm-status');

if (!token) {
  introEl.textContent = 'Denne lenken mangler informasjon. Sjekk at du brukte hele lenken fra e-posten.';
  buttonEl.hidden = true;
}

buttonEl.addEventListener('click', async () => {
  buttonEl.disabled = true;
  statusEl.textContent = 'Et øyeblikk …';
  try {
    const response = await fetch(`${window.API_BASE_URL}/api/public/newsletter/confirm/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: decodeURIComponent(token) }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body?.detail || 'Noe gikk galt. Prøv igjen.');
    introEl.textContent = 'Takk! Du er påmeldt Hennings nyhetsbrev.';
    buttonEl.hidden = true;
    statusEl.textContent = '';
  } catch (err) {
    console.error('Newsletter confirmation failed', err);
    statusEl.textContent = err instanceof TypeError ? 'Fikk ikke kontakt. Sjekk nettet og prøv igjen.' : err.message;
    buttonEl.disabled = false;
  }
});

document.getElementById('year').textContent = new Date().getFullYear();
// Years since the start in 1969, going up on 1 January: by then that year's Christmas is over. The number in the
// HTML is what shows without JavaScript.
document.querySelectorAll('.years').forEach((el) => { el.textContent = new Date().getFullYear() - 1970; });
// «år på rad» counts the Christmases, both ends included: 1969 was the first, so 2026 was the 58th.
document.querySelectorAll('.christmases').forEach((el) => { el.textContent = new Date().getFullYear() - 1969; });
document.getElementById('admin-link').href = window.ADMIN_URL;

const navToggle = document.getElementById('nav-toggle');
const mainNav = document.getElementById('main-nav');

navToggle.addEventListener('click', () => {
  const isOpen = mainNav.classList.toggle('open');
  navToggle.setAttribute('aria-expanded', String(isOpen));
});

mainNav.querySelectorAll('a').forEach((link) => {
  link.addEventListener('click', () => {
    mainNav.classList.remove('open');
    navToggle.setAttribute('aria-expanded', 'false');
  });
});

// The newsletter: hidden until the server says the list is set up. Signing up sends an e-mail, and the address is
// on the list once the button on the page it links to is pressed (nyhetsbrev.html).
const newsletter = document.getElementById('newsletter');
const newsletterForm = document.getElementById('newsletter-form');
const newsletterStatus = document.getElementById('newsletter-status');
const newsletterUrl = `${window.API_BASE_URL}/api/public/newsletter/`;

fetch(newsletterUrl)
  .then((response) => (response.ok ? response.json() : null))
  .then((data) => { if (data?.open) newsletter.hidden = false; })
  .catch(() => {});

newsletterForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = newsletterForm.querySelector('button');
  button.disabled = true;
  newsletterStatus.textContent = 'Sender …';
  try {
    const response = await fetch(`${newsletterUrl}signup/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: document.getElementById('newsletter-email').value,
        website: document.getElementById('newsletter-website').value,
      }),
    });
    const body = await response.json().catch(() => ({}));
    if (response.ok) {
      newsletterStatus.textContent = 'Sjekk e-posten din og trykk på lenken, så er du påmeldt.';
      newsletterForm.reset();
    } else if (response.status === 429) {
      newsletterStatus.textContent = 'Det er sendt flere e-poster allerede. Se i innboksen og søppelposten, eller prøv igjen senere.';
    } else {
      newsletterStatus.textContent = body?.email?.[0] ? 'Skriv en gyldig e-postadresse.' : body?.detail || 'Noe gikk galt. Prøv igjen.';
    }
  } catch (err) {
    console.error('Newsletter signup failed', err);
    newsletterStatus.textContent = 'Fikk ikke kontakt. Sjekk nettet og prøv igjen.';
  }
  button.disabled = false;
});

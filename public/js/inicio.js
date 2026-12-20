// Pantalla 1. Sin servidor (hosting estático) la web pasa a modo demostración.

// Las secciones aparecen al hacer scroll
(() => {
  const root = document.documentElement;
  root.classList.add('js');
  const items = [...document.querySelectorAll('main>section, .modes article, #pasos li')];
  if (!('IntersectionObserver' in window)) return items.forEach(el => el.classList.add('visto'));
  const ver = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('visto'); ver.unobserve(e.target); } }), { threshold: 0.12 });
  items.forEach((el, i) => { el.classList.add('reveal'); el.style.transitionDelay = (el.matches('article, li') ? (i % 4) * 90 : 0) + 'ms'; ver.observe(el); });
})();
(async () => {
  const boton = document.getElementById('login'), aviso = document.getElementById('aviso');
  if (location.search.includes('error')) aviso.textContent = 'No se pudo verificar el acceso con Steam. Inténtalo de nuevo.';
  try {
    const { user } = await (await fetch('api/me')).json();
    if (user) location.replace('panel.html');
  } catch {
    boton.href = 'panel.html';
    boton.textContent = 'Entrar en modo demostración';
    aviso.textContent = 'El inicio de sesión con Steam se activa al publicar la web con su servidor (ver README).';
  }
})();

(() => {
  const prior = document.getElementById('aura-boost-overlay');
  if (prior) return;
  const d = document.createElement('div');
  d.id = 'aura-boost-overlay';
  d.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:linear-gradient(45deg,#ff1744,#ff9100,#ffea00,#00e676,#2979ff,#d500f9);display:flex;align-items:center;justify-content:center;text-align:center;color:white;font:900 8vw Arial,sans-serif;text-shadow:4px 4px 12px #000b;cursor:pointer;padding:20px;box-sizing:border-box';
  d.textContent = '🌈 GAY MODE ACTIVATED 🌈';
  document.body.appendChild(d);
  let timeout;
  const close = () => { clearTimeout(timeout); d.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  d.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  d.animate([{opacity:0,transform:'scale(0.9)'},{opacity:1,transform:'scale(1)'}],{duration:500,easing:'ease-out'});
  timeout = setTimeout(close,6000);
})();
